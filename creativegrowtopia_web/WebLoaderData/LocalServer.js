//
//  GrowServer local endpoint guard
//
//  The CreativeGrowtopia web build was compiled for the public CreativePS
//  server (ws.creativeps.eu / play.creativeps.eu). Without this file the
//  browser client connects straight to the live CreativePS server, even while
//  GrowServer is running locally.
//
//  This script MUST be loaded before GameInterstitial.js / RTLoader.js /
//  client.js. It:
//    1. Exposes LocalServer.websocketUrl, which RTLoader.js passes to
//       Emscripten as Module.websocket.url. Every ENet-over-WebSocket socket
//       then goes to the page origin (GrowServer Caddy, or scripts/serve-web.ts),
//       which forwards it to the WebSocket <-> UDP bridge (127.0.0.1:17012).
//    2. Wraps WebSocket, fetch, XMLHttpRequest and window.open so any URL that
//       still points at *.creativeps.eu, growalonegame.com (the CreativePS
//       discovery file /reEhtkssvWbhygankja.txt, obfuscated in client.wasm) or
//       the patched binary host server.localhost is rewritten to the page
//       origin. GrowServer answers that discovery file with the local address.
//
//  Optional override for testing: add ?ws=wss://host:port/ to the page URL.
//
(function() {
	'use strict';

	// Hosts that must never be contacted directly from the browser client.
	var REDIRECT_HOSTS = [
		/(^|\.)creativeps\.eu$/i,  // original CreativePS endpoints
		/(^|\.)growalonegame\.com$/i, // CreativePS startup flag (GET /reEhtkssvWbhygankja.txt, body "1")
		/^server\.localhost$/i     // host written into client.wasm by scripts/patch-client-local.mjs
	];

	function shouldRedirect(hostname) {
		for (var i = 0; i < REDIRECT_HOSTS.length; i++) {
			if (REDIRECT_HOSTS[i].test(hostname))
				return true;
		}
		return false;
	}

	function defaultWebSocketUrl() {
		return (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/';
	}

	function readWebSocketOverride() {
		var match = /(?:^|[?&])ws=([^&]+)/.exec(location.search);
		if (!match)
			return null;
		try {
			var value = decodeURIComponent(match[1]);
			var parsed = new URL(value);
			if (parsed.protocol === 'ws:' || parsed.protocol === 'wss:')
				return parsed.href;
		}
		catch (error) { /* ignore malformed override */ }
		console.warn('[LocalServer] Ignoring invalid ?ws= override; expected ws:// or wss:// URL.');
		return null;
	}

	var websocketUrl = readWebSocketOverride() || defaultWebSocketUrl();

	function toUrl(value) {
		try {
			return new URL(String(value), location.href);
		}
		catch (error) {
			return null;
		}
	}

	function rewriteWebSocketUrl(value) {
		var parsed = toUrl(value);
		if (!parsed || !shouldRedirect(parsed.hostname))
			return value;
		console.info('[LocalServer] WebSocket ' + parsed.href + ' -> ' + websocketUrl);
		return websocketUrl;
	}

	function rewriteHttpUrl(value) {
		var parsed = toUrl(value);
		if (!parsed || !shouldRedirect(parsed.hostname))
			return value;
		var target = location.origin + parsed.pathname + parsed.search + parsed.hash;
		console.info('[LocalServer] ' + parsed.href + ' -> ' + target);
		return target;
	}

	window.LocalServer = {
		websocketUrl: websocketUrl,
		shouldRedirect: shouldRedirect,
		rewriteWebSocketUrl: rewriteWebSocketUrl,
		rewriteHttpUrl: rewriteHttpUrl
	};

	// --- WebSocket -----------------------------------------------------------
	var NativeWebSocket = window.WebSocket;
	if (NativeWebSocket && !NativeWebSocket.__localServerPatched) {
		var LocalWebSocket = function(url, protocols) {
			var target = rewriteWebSocketUrl(url);
			return protocols === undefined ? new NativeWebSocket(target) : new NativeWebSocket(target, protocols);
		};
		LocalWebSocket.prototype = NativeWebSocket.prototype;
		['CONNECTING', 'OPEN', 'CLOSING', 'CLOSED'].forEach(function(key) {
			try {
				Object.defineProperty(LocalWebSocket, key, { value: NativeWebSocket[key] });
			}
			catch (error) { /* read-only on some engines */ }
		});
		LocalWebSocket.__localServerPatched = true;
		window.WebSocket = LocalWebSocket;
	}

	// --- fetch ---------------------------------------------------------------
	var nativeFetch = window.fetch;
	if (nativeFetch) {
		window.fetch = function(input, init) {
			if (typeof input === 'string' || input instanceof URL) {
				input = rewriteHttpUrl(input);
			}
			else if (input && typeof input.url === 'string') {
				var rewritten = rewriteHttpUrl(input.url);
				if (rewritten !== input.url)
					input = new Request(rewritten, input);
			}
			return nativeFetch.call(this, input, init);
		};
	}

	// --- XMLHttpRequest ------------------------------------------------------
	if (window.XMLHttpRequest) {
		var nativeOpen = XMLHttpRequest.prototype.open;
		XMLHttpRequest.prototype.open = function(method, url) {
			var args = Array.prototype.slice.call(arguments);
			args[1] = rewriteHttpUrl(url);
			return nativeOpen.apply(this, args);
		};
	}

	// --- window.open (shop / external links) ---------------------------------
	var nativeWindowOpen = window.open;
	if (nativeWindowOpen) {
		window.open = function(url) {
			var args = Array.prototype.slice.call(arguments);
			if (url !== undefined)
				args[0] = rewriteHttpUrl(url);
			return nativeWindowOpen.apply(this, args);
		};
	}

	console.info('[LocalServer] Game WebSocket endpoint: ' + websocketUrl);
})();
