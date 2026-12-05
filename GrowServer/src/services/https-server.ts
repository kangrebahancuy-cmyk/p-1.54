import { Hono } from "hono";
import { HTTPS } from "../constants";
import { ensureTlsCertificate } from "../utils/tls";
import { TextParser } from "../utils/text-parser";
import { logger } from "../utils/logger";
import { serverManager } from "../game/server/server-manager";
import { getServerAddress, getWebBridgeAdvertisePort } from "../configs/server-config";

function createLoginText(webClient = false): string {
  const optimalServer = serverManager.getOptimalServer("least_connections");
  const selectedPort = optimalServer ? optimalServer.port.toString() : "17091";

  // The CreativeGrowtopia web client speaks ENet over WebSocket: it connects to
  // wss://<server>:<port>/ where <server>/<port> come straight from this
  // discovery response. Desktop clients use the same host/port over UDP, so
  // one shared response serves both (the WebSocket bridge listens on TCP while
  // the ENet host listens on UDP of the same port).
  const advertisePort = getWebBridgeAdvertisePort() ?? selectedPort;

  // The web client refuses to connect unless server| is exactly
  // "ws.creativeps.eu" (tested: "server.localhost" and others never open a
  // socket). It is only a label: LocalServer.js points the WebSocket at the
  // page origin and the browser never contacts that host. The transport then
  // goes page origin -> serve-web/Caddy -> bridge (17012) -> UDP 2053.
  const serverHost = webClient ? (process.env.GROWSERVER_WEB_SERVER_HOST || "ws.creativeps.eu") : getServerAddress();

  const text = new TextParser();
  if (webClient) {
    // Same layout the CreativeGrowtopia client got from CreativePS (verified
    // against the gt-localhost reference). type2|1 is required: it switches the
    // client to Growtopia's "new packet" ENet framing, which GrowServer's ENet
    // host speaks; with type2|0 the client's CONNECT is silently ignored.
    text.add("server", serverHost);
    text.add("port", advertisePort);
    text.add("type", "1");
    text.add("#maint", "Maintenance");
    text.add("beta_server", serverHost);
    text.add("beta_port", advertisePort);
    text.add("beta_type", "1");
    text.add("type2", "1");
    text.add("meta", "localhost");
    return text.toString() + "\nRTENDMARKERBS1001\n";
  }

  // Desktop clients: unchanged response.
  text.add("server", serverHost);
  text.add("port", advertisePort);
  text.add("loginurl", HTTPS.LOGIN_URL);

  return text.toString() + "\nRTENDMARKERBS1001";
}

export async function createHonoServer(): Promise<void> {
  const app = new Hono();

  const keyPath = HTTPS.TLS_KEY_PATH;
  const certPath = HTTPS.TLS_CERT_PATH;
  await ensureTlsCertificate(certPath, keyPath);

  app.get("/", async (c) => {
    return c.text("hello world");
  });

  app.all("/growtopia/server_data.php", async (c) => {
    const userAgent = c.req.header("user-agent") || "";
    const body = await c.req.parseBody();

    const protocol = typeof body["protocol"] === "string" ? body["protocol"] : "";
    const version = typeof body["version"] === "string" ? body["version"] : "";
    const platform = typeof body["platform"] === "string" ? body["platform"] : "";

<<<<<<< Updated upstream
    const isGameClientUserAgent = userAgent.startsWith(HTTPS.USER_AGENT_PREFIX) || HTTPS.USER_AGENTS.includes(userAgent);
    // The CreativeGrowtopia web client runs in a browser, which cannot override
    // the User-Agent header (it sends e.g. protocol=42424242&platform=9 with a
    // normal "Mozilla/5.0 ..." agent). Accept browser agents too; the body
    // fields are still required.
    const isWebClientUserAgent = userAgent.startsWith("Mozilla/");
    const isValidUserAgent = isGameClientUserAgent || isWebClientUserAgent;
    if (!isValidUserAgent || !protocol || !version || !platform) {
=======
    const isValidUserAgent = userAgent.startsWith(HTTPS.USER_AGENT_PREFIX) || HTTPS.USER_AGENTS.includes(userAgent);
    if (!isValidUserAgent) {
      // Desktop clients identify with an UbiServices SDK user agent. The web
      // (Emscripten) client cannot set a custom User-Agent header because
      // browsers forbid it, so discovery accepts any agent and only logs the
      // mismatch.
      logger.warn({ userAgent, protocol, version, platform }, "server data request without UbiServices user agent (web client?)");
    }

    if (!protocol || !version || !platform) {
>>>>>>> Stashed changes
      logger.warn(
        { userAgent, protocol, version, platform },
        "rejected server data request with missing protocol/version/platform",
      );
      return c.text("forbidden", 403);
    }

    const loginText = createLoginText(isWebClientUserAgent && !isGameClientUserAgent);
    logger.info({ loginText }, "server data response generated");

    return c.text(loginText);
  });

  // CreativeGrowtopia web client startup flag. Before it asks for
  // server_data.php the client downloads this file (originally from the
  // CreativePS host growalonegame.com) and only continues when the body is "1";
  // any other text is shown on screen as a message and startup stops.
  app.all(HTTPS.WEB_CLIENT_STARTUP_FLAG_PATH, (c) => {
    c.header("Cache-Control", "no-store");
    return c.text("1\n");
  });

  Bun.serve({
    fetch: app.fetch,
    hostname: HTTPS.HOST,
    port: HTTPS.PORT,
  });
}
