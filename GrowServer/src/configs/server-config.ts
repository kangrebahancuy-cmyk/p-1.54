import { TOML } from "bun";
import { readFile, writeFile, access, mkdir } from "fs/promises";
import { constants } from "fs";
import { join, dirname } from "path";
import { logger } from "../utils/logger";

/**
 * UDP port of the ENet listener used by the CreativeGrowtopia browser client.
 *
 * The web client always sends Growtopia's "new packet" ENet framing (`type2|1`),
 * whose 6 byte prefix carries `random ^ 2053`. 2053 is CreativePS's WSS port and
 * stays the same whatever port server_data.php returns, and the ENet host drops every non-CONNECT packet
 * whose prefix does not match the port it is bound to. So the bridge has to talk
 * to an ENet host that is literally bound to UDP 2053.
 */
export const WEB_CLIENT_ENET_PORT = 2053;

export interface ServerConfig {
  server?:
    | {
        host?: string | undefined;
        login_domain?: string | undefined;
      }
    | undefined;
  game: {
    server_ports: number[];
    switch_sub_server_ip?: string | undefined;
    default_cdn_server?: string | undefined;
    cdn_server?: string | undefined;
    cdn_server_path?: string | undefined;
  };
  web?: {
    /** Enables the WebSocket <-> UDP ENet bridge for the browser client. */
    enabled?: boolean | undefined;
    /** TCP port the bridge itself listens on (Caddy reverse-proxies WSS here). */
    bridge_port?: number | undefined;
    /** UDP host of the ENet game server the bridge forwards to. */
    game_host?: string | undefined;
    /**
     * UDP port of the ENet game server the bridge forwards to. Defaults to 2053,
     * a dedicated listener started automatically for browser clients (the web
     * client's ENet framing is tied to port 2053, see WEB_CLIENT_ENET_PORT).
     */
    game_port?: number | undefined;
    /** Port advertised to web clients in the relay handshake (defaults to first game port). */
    advertise_port?: number | undefined;
    /** Session idle timeout in milliseconds. */
    idle_timeout_ms?: number | undefined;
  };
}

export interface WebBridgeConfig {
  enabled: boolean;
  listenHost: string;
  listenPort: number;
  gameHost: string | undefined;
  gamePort: number | undefined;
  advertisePort: number | undefined;
  idleTimeoutMs: number;
}

const DEFAULT_SERVER_CONFIG: ServerConfig = {
  server: {
    host: "127.0.0.1",
    login_domain: "login.growserver.test",
  },
  game: {
    server_ports: [17091],
    switch_sub_server_ip: "127.0.0.1",
    default_cdn_server: "growserver-cache.netlify.app",
    cdn_server: "cdn.growserver.test",
    cdn_server_path: "growtopia/",
  },
  web: {
    enabled: true,
    bridge_port: 17012,
    idle_timeout_ms: 5 * 60_000,
  },
};

const DEFAULT_TOML_CONTENT = `# GrowServer Configuration File

[server]
  # Public server address (IP or domain). In development, 127.0.0.1 is used automatically. Or use 0.0.0.0 to listen on all network interfaces.
  host = "127.0.0.1"

  # Domain for the login server.
  login_domain = "login.growserver.test"


[game]
  # Multi-server port listeners (e.g. 17091, 17092)
  server_ports = [17091]

  # When switching server on sub-server, it will using this IP as using 0.0.0.0 will not work. or you could use local ip 192.168.x.x that obtained from ipconfig.
  switch_sub_server_ip = "127.0.0.1"

  # Default CDN Server, serves static content for the game. And also as a fallback server if the cdn_server is not available.
  default_cdn_server = "growserver-cache.netlify.app"

  # Custom CDN Server, host your custom static content for the game. If some file doesnt exist, the default_cdn_server will be used as a fallback.
  cdn_server = "cdn.growserver.test"

  # Where it stores the CDN server content.
  cdn_server_path = "growtopia/"


[web]
  # Bridge WebSocket <-> UDP for the CreativeGrowtopia browser client.
  # The browser client speaks ENet over WebSocket (Emscripten SOCKFS relay);
  # the bridge translates each binary WebSocket message into one ENet UDP
  # datagram toward the game server, and replies back to the same WebSocket.
  # Caddy terminates WSS on the advertised game port and proxies here.
  enabled = true

  # TCP port this bridge listens on. Point the Caddy websocket route here.
  bridge_port = 17012

  # UDP host of the ENet game server (default: 127.0.0.1).
  # game_host = "127.0.0.1"

  # UDP port of the ENet listener the bridge forwards to (default: 2053).
  # The browser client's ENet packets are tied to port 2053 (hard-coded in
  # client.wasm), so GrowServer starts an extra game listener on UDP 2053 for it.
  # game_port = 2053

  # Port reported to the browser in the relay handshake (default: first entry of game.server_ports).
  # advertise_port = 17091

  # Drop a browser session after this much silence, in milliseconds.
  idle_timeout_ms = 300000
`;

let serverConfig: ServerConfig = DEFAULT_SERVER_CONFIG;
let isConfigLoaded = false;

/**
 * Checks if the current environment is development.
 */
export function isDevelopment(): boolean {
  return process.env.NODE_ENV !== "production" && process.env.APP_ENV !== "production";
}

/**
 * Resolves the server host address for game clients.
 * In development, returns "127.0.0.1" to avoid remote network binding issues.
 */
export function getServerAddress(): string {
  if (isDevelopment()) {
    return "127.0.0.1";
  }
  return serverConfig?.server?.host || "127.0.0.1";
}

/**
 * Resolves the login domain for game clients.
 */
export function getLoginDomain(): string {
  return serverConfig?.server?.login_domain || "login.growserver.test";
}

/**
 * Checks if a file exists and is readable.
 */
async function fileExists(path: string): Promise<boolean> {
  try {
    await access(path, constants.R_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * Resolves the configuration file path (checking configs/server.toml first, then server.toml).
 */
async function resolveServerConfigPath(): Promise<string> {
  const possiblePaths = [
    join("configs", "server.toml"),
    join(process.cwd(), "configs", "server.toml"),
    "server.toml",
    join(process.cwd(), "server.toml"),
    join(dirname(process.execPath), "configs", "server.toml"),
    join(dirname(process.execPath), "server.toml"),
  ];

  for (const path of possiblePaths) {
    if (await fileExists(path)) {
      return path;
    }
  }

  return join("configs", "server.toml");
}

/**
 * Loads server configuration from TOML file.
 * If configs/server.toml (or server.toml) does not exist, a new default one is automatically generated in configs/server.toml.
 */
export async function loadServerConfig(): Promise<ServerConfig> {
  if (isConfigLoaded) return serverConfig;

  try {
    const configPath = await resolveServerConfigPath();
    const exists = await fileExists(configPath);

    if (!exists) {
      const parentDir = dirname(configPath);
      if (parentDir && parentDir !== ".") {
        await mkdir(parentDir, { recursive: true });
      }

      await writeFile(configPath, DEFAULT_TOML_CONTENT, "utf-8");
      logger.info({ path: configPath }, "default server.toml generated");
      serverConfig = DEFAULT_SERVER_CONFIG;
      isConfigLoaded = true;
      return serverConfig;
    }

    const configFile = await readFile(configPath, "utf-8");
    const parsed = TOML.parse(configFile.toString()) as Record<string, unknown>;

    const serverObj = (parsed["server"] as Record<string, unknown>) || {};
    const host = typeof serverObj["host"] === "string" ? serverObj["host"].trim() : "127.0.0.1";
    const loginDomain =
      typeof serverObj["login_domain"] === "string" && serverObj["login_domain"].trim()
        ? serverObj["login_domain"].trim()
        : DEFAULT_SERVER_CONFIG.server?.login_domain || "login.growserver.test";

    const gameObj = (parsed["game"] as Record<string, unknown>) || {};
    const rawPorts = gameObj["server_ports"];

    const serverPorts: number[] = Array.isArray(rawPorts) ? rawPorts.map((p) => Number(p)).filter((p) => Number.isInteger(p) && p > 0 && p <= 65535) : [17091];

    const switchSubServerIp =
      typeof gameObj["switch_sub_server_ip"] === "string" && gameObj["switch_sub_server_ip"].trim()
        ? gameObj["switch_sub_server_ip"].trim()
        : DEFAULT_SERVER_CONFIG.game.switch_sub_server_ip;

    const defaultCdnServer =
      typeof gameObj["default_cdn_server"] === "string" && gameObj["default_cdn_server"].trim()
        ? gameObj["default_cdn_server"].trim()
        : DEFAULT_SERVER_CONFIG.game.default_cdn_server;

    const cdnServer =
      typeof gameObj["cdn_server"] === "string" && gameObj["cdn_server"].trim() ? gameObj["cdn_server"].trim() : DEFAULT_SERVER_CONFIG.game.cdn_server;

    const cdnServerPath =
      typeof gameObj["cdn_server_path"] === "string" && gameObj["cdn_server_path"].trim()
        ? gameObj["cdn_server_path"].trim()
        : DEFAULT_SERVER_CONFIG.game.cdn_server_path;

    // Optional [web] section for the WebSocket <-> UDP ENet bridge.
    const webObj = (parsed["web"] as Record<string, unknown>) || {};
    const enabled = typeof webObj["enabled"] === "boolean" ? webObj["enabled"] : DEFAULT_SERVER_CONFIG.web?.enabled ?? true;
    const bridgePort = Number(webObj["bridge_port"]);
    const gameHost =
      typeof webObj["game_host"] === "string" && webObj["game_host"].trim() ? webObj["game_host"].trim() : undefined;
    const gamePortRaw = Number(webObj["game_port"]);
    const advertisePortRaw = Number(webObj["advertise_port"]);
    const idleTimeoutRaw = Number(webObj["idle_timeout_ms"]);
    const loadedWeb: ServerConfig["web"] = {
      enabled,
      bridge_port: Number.isInteger(bridgePort) && bridgePort > 0 && bridgePort <= 65535 ? bridgePort : DEFAULT_SERVER_CONFIG.web?.bridge_port ?? 17012,
      game_host: gameHost,
      game_port: Number.isInteger(gamePortRaw) && gamePortRaw > 0 && gamePortRaw <= 65535 ? gamePortRaw : undefined,
      advertise_port: Number.isInteger(advertisePortRaw) && advertisePortRaw > 0 && advertisePortRaw <= 65535 ? advertisePortRaw : undefined,
      idle_timeout_ms: idleTimeoutRaw > 0 ? Math.floor(idleTimeoutRaw) : DEFAULT_SERVER_CONFIG.web?.idle_timeout_ms ?? 300000,
    };

    const loadedConfig: ServerConfig = {
      server: {
        host: host || "127.0.0.1",
        login_domain: loginDomain,
      },
      game: {
        server_ports: serverPorts.length > 0 ? serverPorts : [17091],
        switch_sub_server_ip: switchSubServerIp,
        default_cdn_server: defaultCdnServer,
        cdn_server: cdnServer,
        cdn_server_path: cdnServerPath,
      },
      web: loadedWeb,
    };

    serverConfig = loadedConfig;
    isConfigLoaded = true;
    return loadedConfig;
  } catch (error) {
    logger.error({ error: error instanceof Error ? error.message : String(error) }, "failed to load server config");
    throw new Error("Failed to load server config: " + error);
  }
}

export { serverConfig };

/**
 * Resolved configuration for the WebSocket <-> UDP ENet bridge ([web] section).
 * Falls back to the first game server port for game/advertise ports.
 */
export function getWebBridgeConfig(): WebBridgeConfig {
  const web = serverConfig?.web ?? {};
  const gamePorts = serverConfig?.game.server_ports ?? [17091];
  const firstGamePort = gamePorts[0] ?? 17091;

  return {
    enabled: web.enabled ?? true,
    listenHost: "127.0.0.1",
    listenPort: web.bridge_port ?? 17012,
    gameHost: web.game_host,
    gamePort: web.game_port ?? WEB_CLIENT_ENET_PORT,
    advertisePort: web.advertise_port ?? firstGamePort,
    idleTimeoutMs: web.idle_timeout_ms ?? 300000,
  };
}

/**
 * Port advertised to web clients in server_data.php discovery and the relay
 * handshake: Caddy serves WSS on this TCP port and proxies it to the bridge.
 * Null when the web bridge is disabled.
 */
export function getWebBridgeAdvertisePort(): number | undefined {
  const web = getWebBridgeConfig();
  if (!web.enabled) return undefined;
  return web.advertisePort;
}
