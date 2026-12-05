import { NodeENetServer, Packet, PacketKind, type Peer } from "growtopia.wasm";
import EventEmitter from "events";
import dayjs from "dayjs";
import { logger } from "../../utils/logger";
import { isDevelopment } from "../../configs/server-config";
import { Player, PlayerStateFlags } from "../player";
import { Collection } from "../../utils/collection";
import { serverManager } from "./server-manager";
import { ExtendBuffer } from "../../utils/extend-buffer";
import { TextParser } from "../../utils/text-parser";
import { decodeTextPacket } from "../../utils/text-packet";
import { TextColor } from "../../utils/text-color";
import { LOGON_MODE, PACKET_TYPE } from "../../constants";
import { GameUpdatePacket } from "../packets/game-packet";
import { AccountDB, PlayerDB, SessionDB } from "../../database/services";
import { GameMessageMap } from "../network/game-message-handler";
import { handleTankPacket } from "../network/tank-handler";
import { decodeWebClientPayload } from "../network/web-client-payload";

export interface GameServerEvents {
  "server:started": (data: { port: number; serverLabel: string }) => void;
  "server:stopped": (data: { port: number; serverLabel: string }) => void;
  "player:connect": (player: Player) => void;
  "player:disconnect": (player: Player) => void;
  "player:receive": (player: Player, packet: Packet, channelID: number) => void;
}

export declare interface GameServer {
  on<K extends keyof GameServerEvents>(event: K, listener: GameServerEvents[K]): this;
  off<K extends keyof GameServerEvents>(event: K, listener: GameServerEvents[K]): this;
  once<K extends keyof GameServerEvents>(event: K, listener: GameServerEvents[K]): this;
  emit<K extends keyof GameServerEvents>(event: K, ...args: Parameters<GameServerEvents[K]>): boolean;
}

export class GameServer extends EventEmitter {
  public uptime = 0;
  public host: NodeENetServer;
  public serverLabel: string;

  constructor(
    public port: number,
    serverLabel?: string,
    public maxPlayers = 1000,
    /** ENet channel limit. The CreativeGrowtopia web client opens 3 channels. */
    channelLimit = 2,
  ) {
    super();
    this.serverLabel = serverLabel ?? `server-${this.port}`;
    this.host = new NodeENetServer("0.0.0.0", this.port, 1024, channelLimit);
  }

  /** Get players connected to this game server instance from central ServerManager */
  public get players(): Collection<string, Player> {
    return serverManager.getPlayersByServer(this.serverLabel);
  }

  /** Get connected player count for this game server */
  public get playerCount(): number {
    return this.players.size;
  }

  public start(): void {
    this.uptime = dayjs().unix();
    this.host.start();
    this.host.startPolling(15);

    this.onConnect();
    this.onDisconnect();
    this.onReceive();

    this.emit("server:started", { port: this.port, serverLabel: this.serverLabel });
  }

  public stop(): void {
    for (const player of this.players.values()) {
      player.disconnect();
    }
    this.emit("server:stopped", { port: this.port, serverLabel: this.serverLabel });
  }

  /** Broadcast a packet to all connected players on this server instance */
  public broadcast(packet: Packet, ignorePlayerID?: string): void {
    for (const [id, player] of this.players) {
      if (ignorePlayerID !== undefined && id === ignorePlayerID) continue;
      player.send(packet);
    }
  }

  public onConnect(): void {
    this.host.emitter.on("connect", (peer: Peer) => {
      const player = new Player(peer, this.serverLabel, this.port);
      serverManager.registerPlayer(player);

      logger.info({ id: player.id, port: this.port, serverLabel: this.serverLabel, playerCount: this.playerCount }, "peer connected");

      const helloPayload = new Uint8Array([1, 0, 0, 0]);
      const helloPacket = new Packet(helloPayload, PacketKind.Reliable);
      player.send(helloPacket);
      player.addStateStatus(PlayerStateFlags.LOGIN_REQUEST);

      this.emit("player:connect", player);
    });
  }

  public onDisconnect(): void {
    this.host.emitter.on("disconnect", (peer: Peer) => {
      const globalID = `${this.serverLabel}:${peer.id}`;
      const player = serverManager.getPlayerByID(globalID);
      if (player) {
        player.leaveWorld(false);
        void player.saveToDatabase();
        serverManager.unregisterPlayer(player);
        this.emit("player:disconnect", player);
      }
      logger.info({ id: globalID, port: this.port, serverLabel: this.serverLabel, playerCount: this.playerCount }, "peer disconnected");
    });
  }

  public onReceive(): void {
    this.host.emitter.on("receive", async (peer: Peer, packet: Packet, channelID: number) => {
      // the CreativeGrowtopia web client XOR-obfuscates what it sends
      const data = decodeWebClientPayload(packet.data());
      const globalID = `${this.serverLabel}:${peer.id}`;
      const player = serverManager.getPlayerByID(globalID);
      if (!player) return;

      try {
        await this.handlePacket(player, data);
      } catch (err) {
        // a bad packet or a vanished peer must never take the server down
        logger.error({ err, id: player.id }, "failed to handle incoming packet");
      }

      this.emit("player:receive", player, packet, channelID);
    });
  }

  /**
   * Handles the initial login packet of the CreativeGrowtopia/ReGrowtopia
   * web client and other legacy (protocol < 100) clients.
   *
   * These clients have no webview login: they connect with plain credentials
   * (tankIDName + tankIDPass) or as a guest (requestedName only) and expect
   * the answer on the SAME connection — SetHasGrowID followed by
   * OnSuperMainStartAcceptLogonHrdxs47254722215a (SuperMain) — instead of the
   * modern OnSendToServer redirect. Without this handler they wait on
   * "Logging on..." forever.
   */
  private async handleLegacyLogin(player: Player, payload: string, text: TextParser): Promise<void> {
    player.auth.parseRaw(payload);

    const growId = player.auth.tankIDName.trim();
    const password = player.auth.tankIDPass;
    const protocol = text.getInt("protocol", 0, 71);

    if (growId && password) {
      // registered account: verify the credentials inline so enter_game
      // renders a logged-in player
      const accountWithPlayer = await AccountDB.getWithPlayer("credential", growId);
      let record = accountWithPlayer?.player;
      let storedPasswordHash = accountWithPlayer?.account.password;

      // legacy player records may only exist in the players table
      if (!record) {
        const legacyPlayer = await PlayerDB.getByName(growId);
        if (legacyPlayer && legacyPlayer.password) {
          record = legacyPlayer;
          storedPasswordHash = legacyPlayer.password;

          await AccountDB.create({
            player_id: legacyPlayer.id,
            provider_id: "credential",
            account_id: legacyPlayer.name,
            password: legacyPlayer.password,
          }).catch(() => {});
        }
      }

      if (!record || !storedPasswordHash || !(await Bun.password.verify(password, storedPasswordHash))) {
        logger.warn({ id: player.id, growId }, "legacy web client credential login rejected");
        player.variants.sendOnConsoleMessage(new TextColor().crazyRed("Invalid GrowID or password.").str());
        player.disconnectLater();
        return;
      }

      player.tankIDName = record.name.toLowerCase();
      player.displayName = record.display_name || record.name;
      player.loadFromRecord(record);
      // the client stores these and logs itself in with them next time
      player.variants.sendSetHasGrowID(true, player.tankIDName, password);

      player.removeStateStatus(PlayerStateFlags.LOGIN_REQUEST);
      player.addStateStatus(PlayerStateFlags.ENTERING_GAME);
      player.variants.sendSuperMain(protocol);
      logger.info({ id: player.id, playerId: record.id, name: record.name }, "legacy web client logged in with growid credentials");
      return;
    }

    // guest login: allocate a persistent guest player record so inventory,
    // gems and clothes survive across sessions
    const requestedBase = (text.get("requestedName") || growId || "Guest").replace(/[^A-Za-z0-9]/g, "").slice(0, 14) || "Guest";
    let guestName = requestedBase;
    for (let attempt = 0; attempt < 100; attempt++) {
      if (!(await PlayerDB.exists(guestName))) break;
      guestName = `${requestedBase}${100 + Math.floor(Math.random() * 900)}`;
    }

    const record = await PlayerDB.create({ name: guestName, display_name: guestName });
    player.tankIDName = guestName.toLowerCase();
    player.displayName = guestName;
    player.loadFromRecord(record);
    // guests get the "Get GrowID" prompt instead of a stored credential
    player.variants.sendSetHasGrowID(false, "", "");
    player.variants.sendOnConsoleMessage(`\`2Logged in as \`#guest\`2 (\`w${guestName}\`2). Register a GrowID on the website to keep your progress!\`\``);

    player.removeStateStatus(PlayerStateFlags.LOGIN_REQUEST);
    player.addStateStatus(PlayerStateFlags.ENTERING_GAME);
    player.variants.sendSuperMain(protocol);
    logger.info({ id: player.id, playerId: record.id, name: guestName }, "legacy web client logged in as guest");
  }

  /**
   * Decodes one incoming packet and dispatches it to the text or tank handlers.
   */
  private async handlePacket(player: Player, data: Uint8Array): Promise<void> {
    {
      const buf = new ExtendBuffer(Array.from(data));
      const type = buf.readI32();
      // in-game protocol inspection during development: text packets only,
      // game packets (movement) arrive many times per second and would flood the console
      if (isDevelopment() && type !== PACKET_TYPE.GAME_PACKET) {
        const packetTypeName = PACKET_TYPE[type] ?? "UNKNOWN";
        player.variants.sendOnConsoleMessage(new TextColor().dev("[DEBUG] ").white("Packet: ").yellow(packetTypeName).lightGray(` (${type})`).str());
      }

      switch (type) {
        case PACKET_TYPE.GENERIC_TEXT:
        case PACKET_TYPE.GAME_MESSAGE:
          const payload = decodeTextPacket(data);
          const text = new TextParser(payload);
          logger.debug({ netID: player.netID, action: text.get("action") || undefined, keys: text.getEntries().map(([key]) => key) }, "text packet received");

          // Initial login packet of the CreativeGrowtopia/ReGrowtopia web
          // client and other legacy (protocol < 100) clients: plain
          // credentials or a guest requestedName inside the packet, no
          // ltoken session and no modern token field. None of the branches
          // below answer it, so the client would wait on "Logging on..."
          // forever (README section 3b).
          if (
            !text.contains("action") &&
            !text.contains("ltoken") &&
            !text.contains("token") &&
            (text.contains("tankIDName") || text.contains("requestedName") || text.contains("protocol"))
          ) {
            await this.handleLegacyLogin(player, payload, text);
            return;
          }

          if (text.contains("action")) {
            const action = text.get("action");

            try {
              const actionFunc = GameMessageMap[action];

              if (actionFunc) {
                await actionFunc(player, text);
              } else {
                throw new Error(`unknown action: ${action}`);
              }
            } catch (e) {
              logger.error(e, "failed to handle action");
            }
          }

          // this is how it handles server static content requests
          if (text.contains("tankIDName") && !text.contains("ltoken") && text.contains("token")) {
            // lift the GDPR chat restriction before the logon is accepted
            player.variants.sendOnOverrideGdprFromServer(Math.max(18, text.getInt("player_age", 0, 18)));
            player.variants.sendSuperMain(text.getInt("protocol", 0, 216));
          }

          if (text.contains("ltoken")) {
            const ltoken = text.get("ltoken");
            const success = player.auth.parseLToken(ltoken);

            if (!success || !player.auth.validate()) {
              return player.variants.sendOnConsoleMessage(new TextColor().crazyRed("Invalid login metadata, try again?").str());
            }

            const sessionToken = player.auth.token;
            const session = sessionToken ? await SessionDB.getByToken(sessionToken) : undefined;
            if (!session) {
              return player.variants.sendOnConsoleMessage(new TextColor().crazyRed("Invalid or expired session token, please login again.").str());
            }

            player.tankIDName = player.auth.tankIDName;
            player.displayName = player.auth.tankIDName;
            player.playerId = session.player_id;

            player.removeStateStatus(PlayerStateFlags.LOGIN_REQUEST);
            player.addStateStatus(PlayerStateFlags.ENTERING_GAME);

            // Fetch database player record to get unique database playerId
            const dbPlayer = await PlayerDB.getByName(player.tankIDName);
            if (dbPlayer) {
              player.playerId = dbPlayer.id;
            }

            // Find optimal target game server dynamically instead of hardcoding
            const optimalServer = serverManager.getOptimalServer("least_connections");
            const targetPort = optimalServer ? optimalServer.port : this.port;
            const targetServerLabel = optimalServer ? optimalServer.serverLabel : this.serverLabel;

            // Prepare sub-server transfer token session with unique database playerId
            const transferSession = player.auth.prepareTransfer({
              playerId: player.playerId,
              sourceServer: this.serverLabel,
              targetServer: targetServerLabel,
              sessionToken,
            });

            player.variants.sendSetHasGrowID(true, player.tankIDName, sessionToken);
            // Send OnSendToServer packet (server address defaults to 127.0.0.1 in dev or configured host)
            player.sendOnSendToServer(undefined, targetPort, "", LOGON_MODE.WELCOME, transferSession.token);
            player.disconnectLater();
          }

          // Handle incoming sub-server transfer validation (after sended OnSendToServer with WELCOME)
          if (text.contains("token") && text.contains("user")) {
            player.auth.parseRaw(payload);
            const token = text.get("token");
            const user = text.get("user");

            player.addStateStatus(PlayerStateFlags.LOGIN_REQUEST);

            const isValidTransfer = player.auth.validateSubServerTransfer(token, user);
            if (!isValidTransfer) {
              player.variants.sendOnConsoleMessage(new TextColor().crazyRed("Sub-server transfer verification failed or expired.").str());
              player.disconnectLater();
              return;
            }

            player.removeStateStatus(PlayerStateFlags.LOGIN_REQUEST);

            // @TODO I'll better check this later
            player.addStateStatus(PlayerStateFlags.IN_GAME);

            const parsedPlayerId = Number(user);
            if (!Number.isNaN(parsedPlayerId) && parsedPlayerId > 0) {
              player.playerId = parsedPlayerId;
            }

            player.tankIDName = player.auth.tankIDName;
            player.displayName = player.auth.tankIDName;

            // load role, gems, level and inventory from the database
            const record = await PlayerDB.getById(player.playerId);
            if (record) {
              player.loadFromRecord(record);
            } else {
              player.loadFromRecord({ id: player.playerId, name: player.tankIDName, display_name: player.tankIDName } as Parameters<typeof player.loadFromRecord>[0]);
              logger.warn({ id: player.id, playerId: player.playerId }, "player record not found, using defaults");
            }

            // a second game connection of the same account replaces the first
            // one; the login connection that redirected us is skipped because
            // it is already closing
            const previous = serverManager.players.find((other) => other !== player && other.playerId === player.playerId && other.hasStateStatus(PlayerStateFlags.IN_GAME));
            if (previous) {
              previous.variants.sendOnConsoleMessage("`4Someone else logged into this account.``");
              previous.leaveWorld(false);
              previous.disconnectLater();
            }

            // the client treats the connection as a guest (chat disabled, no
            // profile) until it is told the GrowID it is logged in with
            const savedToken = player.auth.metadata.tankIDPass || player.auth.transferSession?.sessionToken || "";
            player.variants.sendSetHasGrowID(true, player.tankIDName, savedToken);
            player.variants.sendOnSetFeatureEnableFlags();
            logger.info({ id: player.id, playerId: player.playerId, name: player.tankIDName }, "player sub-server transfer verified successfully");
          }

          break;

        case PACKET_TYPE.GAME_PACKET:
          await handleTankPacket(player, GameUpdatePacket.fromExtendBuffer(buf));
          break;
      }

    }
  }
}
