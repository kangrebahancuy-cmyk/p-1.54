//
//  Creative Growtopia
//  Copyright (C) 2026 iProgramInCpp
//
//  This interstitial script checks if the game is run on a mobile device, and if so, makes the
//  player enter full-screen mode and landscape mode, before the game can run.
//
//  Author: iProgramInCpp, 8 April 2026.
//
var RuntimeDiagnosticEnabled = /(?:^|[?&])runtime_diag=1(?:&|$)/.test(window.location.search);
var RuntimeDiagnosticEvents = [];

function RecordRuntimeDiagnosticEvent(name)
{
	if (!RuntimeDiagnosticEnabled)
		return;

	RuntimeDiagnosticEvents.push(name + ' at ' + new Date().toISOString());
	if (RuntimeDiagnosticEvents.length > 12)
		RuntimeDiagnosticEvents.shift();
}

if (RuntimeDiagnosticEnabled) {
	document.addEventListener('visibilitychange', function() { RecordRuntimeDiagnosticEvent('visibility=' + document.visibilityState); });
	window.addEventListener('pagehide', function() { RecordRuntimeDiagnosticEvent('pagehide'); });
	window.addEventListener('pageshow', function() { RecordRuntimeDiagnosticEvent('pageshow'); });
	var runtimeDiagnosticCanvas = document.getElementById('canvas');
	if (runtimeDiagnosticCanvas) {
		runtimeDiagnosticCanvas.addEventListener('webglcontextlost', function() { RecordRuntimeDiagnosticEvent('webglcontextlost'); });
		runtimeDiagnosticCanvas.addEventListener('webglcontextrestored', function() { RecordRuntimeDiagnosticEvent('webglcontextrestored'); });
	}
	var lastRuntimeDiagnosticMemory = 0;
	window.setInterval(function() {
		var memory = typeof Module !== 'undefined' && Module.wasmMemory;
		var bytes = memory && memory.buffer ? memory.buffer.byteLength : 0;
		if (bytes && bytes !== lastRuntimeDiagnosticMemory) {
			lastRuntimeDiagnosticMemory = bytes;
			RecordRuntimeDiagnosticEvent('wasm memory=' + Math.round(bytes / 1048576) + ' MiB');
		}
	}, 2000);
}

var GameStartup = {
	Started: false,
	Ready: false,
	Failed: false,
	Stage: 'Setting up...',
	SetStage: function(text) {
		if (this.Ready || this.Failed || !text)
			return;

		this.Stage = text;
		var loader = document.getElementById('loader');
		loader.style.display = '';
		loader.querySelector('.loadingtext').textContent = text;
	},
	IsExpectedExit: function(error) {
		// mainf installs Emscripten's live main loop by throwing this sentinel.
		return error === 'unwind';
	},
	Fail: function(error, force) {
		if ((this.Ready && !force) || this.Failed || this.IsExpectedExit(error))
			return;

		this.Failed = true;
		var details = error;
		if (details && typeof details === "object" && details.reason)
			details = details.reason;
		var message;
		if (details instanceof Error) {
			message = (details.name ? details.name + ": " : "") + details.message;
		} else if (details && typeof details === "object") {
			var fields = [];
			["name", "message", "code", "errno", "syscall", "path"].forEach(function(key) {
				if (details[key] !== undefined && details[key] !== null && details[key] !== "") fields.push(key + "=" + String(details[key]));
			});
			try { message = fields.length ? fields.join(", ") : JSON.stringify(details); }
			catch (formatError) { message = Object.prototype.toString.call(details); }
		} else { message = String(details); }
		if (RuntimeDiagnosticEnabled) {
			var stackSource = details && details.stack ? details.stack : (error && error.stack ? error.stack : null);
			var stack = stackSource ? String(stackSource).split('\n').slice(0, 24).join('\n') : '(unavailable)';
			message += '\nRuntime diagnostic: ready=' + this.Ready + ', standalone=' + !!navigator.standalone + ', visibility=' + document.visibilityState + ', url=' + location.href;
			var memory = typeof Module !== 'undefined' && Module.wasmMemory;
			if (memory && memory.buffer)
				message += ', wasm memory=' + Math.round(memory.buffer.byteLength / 1048576) + ' MiB, shared=' + (typeof SharedArrayBuffer !== 'undefined' && memory.buffer instanceof SharedArrayBuffer);
			message += '\nRecent events: ' + (RuntimeDiagnosticEvents.length ? RuntimeDiagnosticEvents.join('; ') : '(none)');
			message += '\nStack:\n' + stack;
		}
		var loader = document.getElementById('loader');
		loader.style.display = '';
		loader.querySelector('.spinner').style.display = 'none';
		loader.querySelector('.progress').style.display = 'none';

		var text = loader.querySelector('.loadingtext');
		text.style.maxWidth = '90vw';
		text.style.overflowWrap = 'anywhere';
		if (RuntimeDiagnosticEnabled) {
			text.style.whiteSpace = 'pre-wrap';
			text.style.fontSize = '13px';
			text.style.maxHeight = '85vh';
			text.style.overflowY = 'auto';
		}
		if (typeof GraphicsDiagnostics !== 'undefined' && GraphicsDiagnostics.Enabled) {
			message += '\nWebGL diagnostic (copy this):\n' + GraphicsDiagnostics.Report();
			text.style.whiteSpace = 'pre-wrap';
			text.style.fontSize = '13px';
			text.style.maxHeight = '85vh';
			text.style.overflowY = 'auto';
		}
		text.textContent = 'Unable to start during "' + this.Stage + '": ' + message;
		console.error('Game startup failed:', error);
	},
	ShowGraphicsStatus: function(message) {
		if (this.Failed)
			return;
		this.Stage = message;
		var loader = document.getElementById('loader');
		loader.style.display = '';
		loader.querySelector('.progress').style.display = 'none';
		loader.querySelector('.spinner').style.display = '';
		var text = loader.querySelector('.loadingtext');
		if (typeof GraphicsDiagnostics !== 'undefined' && GraphicsDiagnostics.Enabled) {
			message += '\n' + GraphicsDiagnostics.Report();
			text.style.whiteSpace = 'pre-wrap';
			text.style.fontSize = '13px';
			text.style.maxHeight = '85vh';
			text.style.overflowY = 'auto';
		}
		text.textContent = message;
	},
	Finish: function() {
		if (this.Failed)
			return;

		this.Ready = true;
		document.getElementById('loader').style.display = 'none';
		// Keep fatal WASM/OOM reporting after startup; routine errors remain in
		// the console because Fail ignores them once the game is ready.
	}
};

function OnGameStartupError(event)
{
	if (event.error || event.message) {
		var error = event.error || event.message;
		var fatal = (typeof WebAssembly !== 'undefined' && typeof WebAssembly.RuntimeError === 'function' && error instanceof WebAssembly.RuntimeError) || /out of memory/i.test(String(error));
		GameStartup.Fail(error, fatal);
	}
}

function OnGameStartupRejection(event)
{
	OnGameStartupError({error: event.reason});
}

function initInterstitial()
{
	hideEnterFullscreenPopup();
	hideHideAllElement();
	
	if (!isOnMobileDevice()) {
		// forget all of that, just get us into the game.
		launchGame();
		return;
	}
	
	hideLoader();

// below doesn't work, just depend on the game polling for it
	//['fullscreenchange', 'webkitfullscreenchange', 'mozfullscreenchange', 'msfullscreenchange'].forEach(event => {
	//	document.addEventListener('fullscreenchange', checkFullscreenChange());
	//});
}

function evenSupportsFullscreen()
{
	// Safari on iOS doesn't support fullscreen, so check for this.  They'll struggle to
	// keep the game in view because of the address bar sadly.
	return document.documentElement.requestFullscreen !== undefined;
}

function enterFullscreenMode()
{
	document.documentElement.requestFullscreen();
}

function dismissInterstitial()
{
	if (!isInLandscapeMode()) {
		showError("You need to rotate your device to landscape mode to play Growtopia.");
		return;
	}
	
	if (evenSupportsFullscreen()) {
		document.documentElement.requestFullscreen().catch(err => {
			showError("You need to accept entering full-screen mode to play Growtopia.");
		})
		.then(() => {
			launchGame();
		});
	}
	else {
		launchGame();
	}
}

function isOnMobileDevice()
{
	return /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent) ||
           (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

function isInLandscapeMode()
{
	return window.innerWidth >= window.innerHeight;
}

function launchGame()
{
	if (GameStartup.Started)
		return;

	if (!window.isSecureContext) {
		showLoader();
		var insecureLoader = document.getElementById('loader');
		insecureLoader.querySelector('.spinner').style.display = 'none';
		insecureLoader.querySelector('.loadingtext').textContent = 'GrowServer Web Client requires HTTPS, or http://localhost during local development. Open this page through the GrowServer Caddy web host.';
		return;
	}

	if (!window.crossOriginIsolated || typeof SharedArrayBuffer === 'undefined') {
		showLoader();
		var loader = document.getElementById('loader');
		loader.querySelector('.spinner').style.display = 'none';
		loader.querySelector('.loadingtext').textContent = 'GrowServer web hosting is missing the required response headers: Cross-Origin-Opener-Policy: same-origin and Cross-Origin-Embedder-Policy: require-corp. Configure these headers in Caddy; this cannot be fixed by JavaScript alone.';
		return;
	}

	GameStartup.Started = true;
	window.addEventListener('error', OnGameStartupError);
	window.addEventListener('unhandledrejection', OnGameStartupRejection);
	GameStartup.SetStage('Loading game loader...');

	// This bootstraps the actual game and will let us through.
	var script = document.createElement('script');
	script.src = 'WebLoaderData/RTLoader.js?v=4';
	script.onerror = function() {
		GameStartup.Fail('Could not download ' + script.src);
	};
	document.body.appendChild(script);
	
	// TODO: It might be useful later though, what if they leave full-screen or enter portrait mode?
	var interstitial = document.getElementById("interstitial");
	interstitial.parentNode.removeChild(interstitial);
	
	showLoader();
}

function hideLoader()
{
	var loader = document.getElementById("loader");
	loader.style.display = 'none';
}

function showLoader()
{
	var loader = document.getElementById("loader");
	loader.style.display = '';
}

function hideEnterFullscreenPopup()
{
	var popup = document.getElementById('enterFullScreenPopup');
	popup.style.display = 'none';
}

function showEnterFullscreenPopup()
{
	var popup = document.getElementById('enterFullScreenPopup');
	popup.style.display = '';
}

function hideHideAllElement()
{
	var elem = document.getElementById('hideAll');
	elem.parentNode.removeChild(elem);
}

function showError(text)
{
	var errorText = document.getElementById("errortext");
	errorText.innerHTML = text;
}

function isInFullScreen()
{
	if (!evenSupportsFullscreen())
		return true;
	
	return document.fullscreenElement;
}

function checkFullscreenChange()
{
	if (!isInFullScreen() || !isInLandscapeMode()) {
		showEnterFullscreenPopup();
	} else {
		hideEnterFullscreenPopup();
	}
}

// entry point:
initInterstitial();


<<<<<<< Updated upstream
// NOTE: the game WebSocket endpoint is configured in RTLoader.js
// (Module.websocket.url, from LocalServer.js). Defining `var Module` here does
// not work: RTLoader.js is loaded afterwards and replaces the whole Module
// object, which is why the client kept connecting to the live CreativePS server.
=======
// Local server routing.
//
// This client build has a third-party game host embedded in its engine, so
// every network request it makes must be pointed back at the page origin,
// where the local GrowServer Caddy serves discovery (/growtopia/
// server_data.php), login pages and the WebSocket<->UDP ENet bridge. Two
// layers keep traffic local:
//
// 1. Module.websocket below: the Emscripten SOCKFS layer replaces the address
//    of every in-game socket with the page origin.
// 2. The constructor rewrites here: any WebSocket/XHR URL still aimed at the
//    embedded host (workers or code paths that bypass SOCKFS) is redirected
//    before it can leave the page.
(function installLocalRouting()
{
	var PAGE_HOST = window.location.host;
	var PAGE_ORIGIN = window.location.origin;
	var LOCAL_WS_URL = "wss://" + PAGE_HOST + "/";
	var EMBEDDED_HOST = /creativeps\.eu/i;

	function toLocalHttpUrl(url)
	{
		try {
			var parsed = new URL(url, PAGE_ORIGIN);
			if (!EMBEDDED_HOST.test(parsed.hostname))
				return url;
			parsed.protocol = window.location.protocol === "https:" ? "https:" : "http:";
			parsed.host = PAGE_HOST;
			return parsed.toString();
		} catch (error) {
			return url;
		}
	}

	// WebSocket: route sockets aimed at the embedded host to the page origin.
	var NativeWebSocket = window.WebSocket;
	function LocalWebSocket(url, protocols)
	{
		if (typeof url === "string" && EMBEDDED_HOST.test(url))
			url = LOCAL_WS_URL;
		return protocols === undefined ? new NativeWebSocket(url) : new NativeWebSocket(url, protocols);
	}
	LocalWebSocket.prototype = NativeWebSocket.prototype;
	["CONNECTING", "OPEN", "CLOSING", "CLOSED"].forEach(function(name) {
		LocalWebSocket[name] = NativeWebSocket[name];
	});
	window.WebSocket = LocalWebSocket;

	// XHR: discovery/CDN fetches aimed at the embedded host keep their path but
	// target the page origin.
	var nativeOpen = XMLHttpRequest.prototype.open;
	XMLHttpRequest.prototype.open = function(method, url)
	{
		var rest = Array.prototype.slice.call(arguments, 2);
		return nativeOpen.apply(this, [method, toLocalHttpUrl(url)].concat(rest));
	};
})();

var Module =
{
	// Emscripten SOCKFS override: every in-game ENet socket is dialed at the
	// page origin (GrowServer Caddy), which routes WSS to the local
	// WebSocket<->UDP bridge instead of the host embedded in this build.
	websocket: {
		url: "wss://" + window.location.host + "/"
	}
};
>>>>>>> Stashed changes
