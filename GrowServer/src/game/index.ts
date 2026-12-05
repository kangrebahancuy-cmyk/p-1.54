import { serverConfig, getWebBridgeConfig } from "../configs/server-config";
import { logger } from "../utils/logger";
import { initItems } from "./item/item-info";
import { loadItemsWiki } from "./item/item-wiki";
import { serverManager } from "./server/server-manager";
import { worldManager } from "./world/world-manager";
import { registerGameConsoleCommands } from "../cli/game-commands";
import { loadStoreCatalog } from "./network/store-catalog";
import { startServerTicks, stopServerTicks } from "./server-tick";

export async function startGameServer(): Promise<void> {
  const ports = serverConfig?.game.server_ports ?? [];

  for (const port of ports) {
    serverManager.addServer(port);
  }

  // The browser client's ENet framing only works against a host bound to
  // UDP 2053 (see WEB_CLIENT_ENET_PORT), so give the WebSocket bridge its own
  // listener unless it already exists or points to another machine.
  const web = getWebBridgeConfig();
  const bridgeIsLocal = !web.gameHost || web.gameHost === "127.0.0.1" || web.gameHost === "localhost";
  if (web.enabled && bridgeIsLocal && web.gamePort && !ports.includes(web.gamePort)) {
    // The web client opens 3 ENet channels and stays silent if we only grant 2.
    serverManager.addServer(web.gamePort, `web-${web.gamePort}`, 1024, 3);
  }

  await initItems();
  await loadItemsWiki();
  loadStoreCatalog();
  registerGameConsoleCommands();
  startAutosave();
  startServerTicks();
  logger.info({ totalServers: serverManager.getAllServers().length }, "all game servers initialized");
}

/** Interval between periodic saves of online players and changed worlds. */
const AUTOSAVE_INTERVAL_MS = 60_000;
let autosaveTimer: ReturnType<typeof setInterval> | null = null;

/**
 * Saves every online player and every world with unsaved changes.
 */
export async function saveGameState(): Promise<void> {
  for (const player of serverManager.players.values()) {
    await player.saveToDatabase();
  }
  await worldManager.saveAll();
}

function startAutosave(): void {
  if (autosaveTimer) return;
  autosaveTimer = setInterval(() => {
    saveGameState().catch((err) => logger.error({ err }, "autosave failed"));
  }, AUTOSAVE_INTERVAL_MS);
}

/**
 * Persists every player and pending world before the process exits.
 */
export async function shutdownGameServer(): Promise<void> {
  if (autosaveTimer) {
    clearInterval(autosaveTimer);
    autosaveTimer = null;
  }
  stopServerTicks();
  for (const player of serverManager.players.values()) {
    player.variants.sendOnConsoleMessage("`4The server is restarting.`` Please reconnect in a moment.");
    player.leaveWorld(false);
    await player.saveToDatabase();
    player.disconnectLater();
  }
  // give ENet a moment to deliver the disconnects before the sockets close
  await new Promise((resolve) => setTimeout(resolve, 500));
  for (const server of serverManager.getAllServers()) server.stop();
  await worldManager.saveAll();
}

export { serverManager, worldManager };
export * from "./player";
export * from "./server/game-server";
export * from "./server/server-manager";
export * from "./world/world";
