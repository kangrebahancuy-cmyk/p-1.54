import { createSocket, type Socket } from "node:dgram";
import type { ServerWebSocket } from "bun";
import { serverConfig, getWebBridgeConfig } from "../configs/server-config";
import { logger } from "../utils/logger";

/**
 * Emscripten SOCKFS WebSocket relay handshake.
 * The first binary message a browser client sends on a fresh connection is
 * `FF FF FF FF 'p' 'o' 'r' 't' <sport BE16>` announcing its pseudo source port.
 * The relay answers `FF FF FF FF 'p' 'o' 'r' 't' <newport BE16>` which the
 * client stores as the peer port (see SOCKFS.websocket_sock_ops.handlePeerEvents
 * in creativegrowtopia_web/client.js).
 */
const WS_HANDSHAKE_MAGIC = Buffer.from([0xff, 0xff, 0xff, 0xff, 0x70, 0x6f, 0x72, 0x74]); // "port"

/** Milliseconds without traffic before a relay session is dropped. */
const DEFAULT_IDLE_TIMEOUT_MS = 5 * 60_000;

/** Detects the 10 byte Emscripten relay handshake message. */
export function isRelayHandshake(data: Uint8Array): boolean {
  return (
    data.length === 10 &&
    data[0] === 0xff &&
    data[1] === 0xff &&
    data[2] === 0xff &&
    data[3] === 0xff &&
    data[4] === 0x70 &&
    data[5] === 0x6f &&
    data[6] === 0x72 &&
    data[7] === 0x74
  );
}

/**
 * CreativeGrowtopia's ENet build sends its own 10 byte routing header as the
 * very first datagram of a session: `BF D4 12 8C CD 67 AF 69 <u16>`. It was
 * meant for CreativePS's WebSocket -> UDP proxy and is not ENet traffic, so the
 * bridge swallows it instead of forwarding it to the game server.
 */
export function isCreativeRoutingHeader(data: Uint8Array): boolean {
  return (
    data.length === 10 &&
    data[0] === 0xbf &&
    data[1] === 0xd4 &&
    data[2] === 0x12 &&
    data[3] === 0x8c &&
    data[4] === 0xcd &&
    data[5] === 0x67 &&
    data[6] === 0xaf &&
    data[7] === 0x69
  );
}

/** Builds the `FF FF FF FF "port" <port BE16>` relay message. */
export function buildRelayHandshake(port: number): Uint8Array {
  const packet = new Uint8Array(10);
  packet.set(WS_HANDSHAKE_MAGIC, 0);
  packet[8] = (port & 0xff00) >> 8;
  packet[9] = port & 0xff;
  return packet;
}

let bridgeServer: ReturnType<typeof Bun.serve> | null = null;
const sessions = new Set<BridgeSession>();
const sessionRefs = new WeakMap<ServerWebSocket, BridgeSession>();

interface BridgeSession {
  /** Browser-side WebSocket connection (one WebSocket == one ENet peer). */
  ws: ServerWebSocket;
  /** UDP socket used toward the GrowServer ENet host. */
  udp: Socket;
  /** True once the 10 byte relay handshake has been observed. */
  handshakeDone: boolean;
  /** Idle reaping timer handle. */
  idleTimer: ReturnType<typeof setTimeout> | null;
  /** Milliseconds without traffic before the session is dropped. */
  idleTimeoutMs: number;
  /** Monotonic last-activity timestamp. */
  lastActivity: number;
}

function armIdleTimer(session: BridgeSession): void {
  if (session.idleTimer) clearTimeout(session.idleTimer);
  const remaining = Math.max(0, session.idleTimeoutMs - (Date.now() - session.lastActivity));
  session.idleTimer = setTimeout(() => terminateSession(session, "idle timeout"), remaining);
}

function terminateSession(session: BridgeSession, reason: string): void {
  if (session.idleTimer) clearTimeout(session.idleTimer);
  session.idleTimer = null;
  try {
    session.udp.close();
  } catch {}
  try {
    session.ws.close();
  } catch {}
  sessions.delete(session);
  sessionRefs.delete(session.ws);
  logger.info({ reason, activeSessions: sessions.size }, "websocket bridge session closed");
}

function touchSession(session: BridgeSession): void {
  session.lastActivity = Date.now();
  armIdleTimer(session);
}

/**
 * WebSocket <-> UDP ENet bridge for the CreativeGrowtopia web client.
 *
 * The browser client speaks ENet over an Emscripten SOCKFS WebSocket: every
 * binary WebSocket message after the relay handshake is exactly one ENet UDP
 * datagram and vice versa. Each WebSocket session gets a dedicated UDP socket,
 * so GrowServer sees the bridge as a normal ENet peer while the browser keeps
 * a single long-lived WebSocket. ENet framing is relayed byte-for-byte; the
 * bridge never inspects or rewrites ENet protocol data.
 *
 * The bridge listens on its own TCP port (default 17012). Caddy terminates
 * WSS on the advertised game port (e.g. 17091, TCP) and reverse-proxies to
 * this bridge, which lets desktop (UDP) and web (WSS) clients share the exact
 * same `server|<host>` / `port|<port>` discovery response.
 */
export function startWebsocketBridge(): { port: number; advertisePort: number } {
  const web = getWebBridgeConfig();

  if (!web.enabled) {
    logger.info("websocket bridge disabled in [web] config");
    return { port: 0, advertisePort: 0 };
  }

  const gamePorts = serverConfig?.game.server_ports ?? [17091];
  const gameHost = web.gameHost ?? "127.0.0.1";
  const gamePort = web.gamePort ?? gamePorts[0] ?? 17091; // defaults to the 2053 web listener
  const advertisePort = web.advertisePort ?? gamePorts[0] ?? 17091;

  const server = Bun.serve({
    hostname: web.listenHost,
    port: web.listenPort,

    fetch(req: Request, serverObj): Response | undefined {
      if (serverObj.upgrade(req)) return;
      // Health endpoint for monitoring; anything else is not part of the bridge.
      return new Response("CreativeGrowtopia ENet WebSocket bridge\n", {
        status: 200,
        headers: { "Content-Type": "text/plain" },
      });
    },

    websocket: {
      open(ws) {
        const udp = createSocket("udp4");
        const session: BridgeSession = {
          ws,
          udp,
          handshakeDone: false,
          idleTimer: null,
          idleTimeoutMs: web.idleTimeoutMs,
          lastActivity: Date.now(),
        };
        sessions.add(session);
        sessionRefs.set(ws, session);

        udp.on("message", (msg: Buffer) => {
          try {
            // One UDP datagram == one binary WebSocket message.
            logger.debug(
              { bytes: msg.length, head: Array.from(msg.slice(0, 8)).map((b) => b.toString(16).padStart(2, "0")).join(" ") },
              "bridge udp->ws",
            );
            ws.send(new Uint8Array(msg));
            touchSession(session);
          } catch {
            terminateSession(session, "websocket send failed");
          }
        });

        udp.on("error", (err: Error) => {
          logger.error({ err: err.message }, "bridge udp socket error");
          terminateSession(session, "udp error");
        });

        // Bind a dedicated ephemeral socket toward the game server so replies
        // always return to this WebSocket session only.
        udp.bind(0, "127.0.0.1", () => {
          const address = udp.address();
          logger.debug(
            { udpPort: typeof address === "object" ? address.port : address },
            "bridge session udp socket bound",
          );
        });

        touchSession(session);
        logger.info(
          { activeSessions: sessions.size, remote: ws.remoteAddress ?? "unknown" },
          "websocket bridge session opened",
        );
      },

      message(ws, message) {
        const session = sessionRefs.get(ws);
        if (!session) return;

        // Standalone Uint8Array copy (the buffer may wrap pooled memory).
        const data: Uint8Array =
          typeof message === "string"
            ? new TextEncoder().encode(message)
            : message instanceof Uint8Array
              ? new Uint8Array(message)
              : new Uint8Array(message as ArrayBuffer);

        touchSession(session);

        if (isRelayHandshake(data) && !session.handshakeDone) {
          session.handshakeDone = true;
          const clientSport = ((data[8] ?? 0) << 8) | (data[9] ?? 0);
          // Reply with the advertised game port so the browser addresses ENet to
          // (server|host):(port|) exactly like desktop clients do.
          ws.send(buildRelayHandshake(advertisePort));
          logger.debug({ clientSport, advertisePort }, "bridge relay handshake completed");
          return;
        }

        if (isCreativeRoutingHeader(data)) {
          logger.debug({ head: Buffer.from(data).toString("hex") }, "bridge dropped CreativeGrowtopia routing header");
          return;
        }

        // Everything else is raw ENet traffic destined for the game server.
        logger.debug({ bytes: data.length, head: Array.from(data.slice(0, 8)).map((b) => b.toString(16).padStart(2, "0")).join(" ") }, "bridge ws->udp");
        session.udp.send(data, gamePort, gameHost, (err) => {
          if (err) {
            logger.error({ err: err.message }, "bridge udp send failed");
            terminateSession(session, "udp send failed");
          }
        });
      },

      close(ws) {
        const session = sessionRefs.get(ws);
        if (!session) return;
        // Closing the UDP socket makes GrowServer's ENet host drop the peer.
        terminateSession(session, "websocket closed");
      },
    },
  });

  bridgeServer = server;
  logger.info(
    {
      listen: `${web.listenHost}:${server.port}`,
      upstream: `${gameHost}:${gamePort} (UDP)`,
      advertisePort,
      idleTimeoutMs: web.idleTimeoutMs,
    },
    "websocket <-> udp enet bridge started (creativegrowtopia web client transport)",
  );

  return { port: server.port ?? web.listenPort, advertisePort };
}

/** Stops the bridge server and every active relay session. */
export function stopWebsocketBridge(): void {
  for (const session of [...sessions]) {
    terminateSession(session, "bridge shutdown");
  }
  if (bridgeServer) {
    bridgeServer.stop();
    bridgeServer = null;
    logger.info("websocket bridge stopped");
  }
}
