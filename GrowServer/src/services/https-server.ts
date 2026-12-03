import { Hono } from "hono";
import { HTTPS } from "../constants";
import { ensureTlsCertificate } from "../utils/tls";
import { TextParser } from "../utils/text-parser";
import { logger } from "../utils/logger";
import { serverManager } from "../game/server/server-manager";
import { getServerAddress, getWebBridgeAdvertisePort } from "../configs/server-config";

function createLoginText(): string {
  const optimalServer = serverManager.getOptimalServer("least_connections");
  const selectedPort = optimalServer ? optimalServer.port.toString() : "17091";

  // The CreativeGrowtopia web client speaks ENet over WebSocket: it connects to
  // wss://<server>:<port>/ where <server>/<port> come straight from this
  // discovery response. Desktop clients use the same host/port over UDP, so
  // one shared response serves both (the WebSocket bridge listens on TCP while
  // the ENet host listens on UDP of the same port).
  const advertisePort = getWebBridgeAdvertisePort() ?? selectedPort;

  const text = new TextParser();
  text.add("server", getServerAddress());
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

    const isValidUserAgent = userAgent.startsWith(HTTPS.USER_AGENT_PREFIX) || HTTPS.USER_AGENTS.includes(userAgent);
    if (!isValidUserAgent || !protocol || !version || !platform) {
      logger.warn(
        { userAgent, protocol, version, platform },
        "rejected server data request with unexpected user agent or body",
      );
      return c.text("forbidden", 403);
    }

    const loginText = createLoginText();
    logger.info({ loginText }, "server data response generated");

    return c.text(loginText);
  });

  Bun.serve({
    fetch: app.fetch,
    hostname: HTTPS.HOST,
    port: HTTPS.PORT,
  });
}
