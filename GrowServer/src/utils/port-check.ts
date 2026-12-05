import { execSync } from "child_process";
import { createServer } from "net";

export interface RequiredPort {
  /** Human readable owner of the port, e.g. "HTTPS (server_data.php)". */
  name: string;
  host: string;
  port: number;
}

interface PortOwner {
  pid: number;
  processName?: string | undefined;
}

/**
 * Tries to bind host:port exactly like Bun.serve would and releases it again.
 * Resolves with the bind error code (EADDRINUSE / EACCES / ...) or null when free.
 */
function probePort(host: string, port: number): Promise<string | null> {
  return new Promise((resolve) => {
    const srv = createServer();
    srv.once("error", (err: NodeJS.ErrnoException) => {
      resolve(err.code ?? err.message ?? "unknown");
    });
    srv.listen({ host, port, exclusive: true }, () => {
      srv.close(() => resolve(null));
    });
  });
}

function run(cmd: string): string {
  try {
    return execSync(cmd, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], windowsHide: true, timeout: 5000 });
  } catch {
    return "";
  }
}

/** Finds the process listening on a TCP port (best effort, no extra tools needed on Windows). */
function findPortOwner(port: number): PortOwner | undefined {
  if (process.platform === "win32") {
    // Columns: Proto  Local Address  Foreign Address  State  PID
    const out = run("netstat -ano -p tcp");
    for (const line of out.split(/\r?\n/)) {
      const cols = line.trim().split(/\s+/);
      if (cols.length < 5 || cols[0]?.toUpperCase() !== "TCP") continue;
      const local = cols[1] ?? "";
      if (!local.endsWith(`:${port}`)) continue;
      // The state text is localized on non-English Windows, but a listening
      // socket always has a foreign address of 0.0.0.0:0 / [::]:0.
      const foreign = cols[2] ?? "";
      if (!/LISTEN/i.test(cols[3] ?? "") && !/:0$/.test(foreign)) continue;
      const pid = Number(cols[cols.length - 1]);
      if (!Number.isInteger(pid) || pid <= 0) continue;
      // "bun.exe","1234","Console","1","50,000 K" (no match -> localized INFO text)
      const task = run(`tasklist /FI "PID eq ${pid}" /FO CSV /NH`);
      const fields = task.trim().split(",").map((f) => f.replace(/"/g, "").trim());
      const name = fields[1] === String(pid) ? fields[0] : undefined;
      return { pid, processName: name };
    }
    return undefined;
  }

  // Linux / macOS
  const lsof = run(`lsof -nP -iTCP:${port} -sTCP:LISTEN -Fpc`);
  const pidMatch = lsof.match(/^p(\d+)/m);
  if (pidMatch) {
    const nameMatch = lsof.match(/^c(.+)$/m);
    return { pid: Number(pidMatch[1]), processName: nameMatch?.[1] };
  }
  const ss = run(`ss -ltnpH "sport = :${port}"`);
  const ssMatch = ss.match(/\("([^"]+)",pid=(\d+)/);
  if (ssMatch) return { pid: Number(ssMatch[2]), processName: ssMatch[1] };
  return undefined;
}

/**
 * Windows (Hyper-V / WSL2 / Docker / winnat) can reserve TCP port ranges. Binding
 * such a port fails like "port in use" even though no process owns it.
 */
function findWindowsExcludedRange(port: number): string | undefined {
  if (process.platform !== "win32") return undefined;
  const out = run("netsh interface ipv4 show excludedportrange protocol=tcp");
  for (const line of out.split(/\r?\n/)) {
    const m = line.trim().match(/^(\d+)\s+(\d+)/);
    if (!m) continue;
    const start = Number(m[1]);
    const end = Number(m[2]);
    if (port >= start && port <= end) return `${start}-${end}`;
  }
  return undefined;
}

function killHint(pid: number): string {
  return process.platform === "win32" ? `taskkill /PID ${pid} /F` : `kill ${pid}`;
}

/**
 * Checks that every port GrowServer needs can be bound before any server starts,
 * and throws one readable error explaining who holds a busy port and how to fix it
 * (instead of Bun's generic "Failed to start server. Is port 17900 in use?").
 */
export async function assertPortsAvailable(ports: RequiredPort[]): Promise<void> {
  const problems: string[] = [];

  for (const { name, host, port } of ports) {
    const code = await probePort(host, port);
    if (!code) continue;

    const owner = findPortOwner(port);
    if (owner) {
      const who = owner.processName ? `${owner.processName} (PID ${owner.pid})` : `PID ${owner.pid}`;
      const isOldGrowServer = /^(bun|node)(\.exe)?$/i.test(owner.processName ?? "");
      problems.push(
        `- TCP ${port} (${name}) is already used by ${who}.` +
          (isOldGrowServer
            ? " This is most likely a GrowServer that is still running (another terminal, START_GROWSERVER, or a leftover from a previous 'bun run dev')."
            : "") +
          ` Close it or run: ${killHint(owner.pid)}`,
      );
      continue;
    }

    const range = findWindowsExcludedRange(port);
    if (range) {
      problems.push(
        `- TCP ${port} (${name}) is inside the Windows reserved port range ${range} (Hyper-V / WSL2 / Docker). ` +
          "Fix: open an Administrator terminal and run 'net stop winnat' then 'net start winnat', " +
          "or reserve the GrowServer ports permanently: " +
          `'netsh int ipv4 add excludedportrange protocol=tcp startport=${port} numberofports=1' (run it while winnat is stopped).`,
      );
      continue;
    }

    problems.push(
      `- TCP ${port} (${name}) cannot be bound on ${host} (${code}). ` +
        (process.platform === "win32"
          ? `Check with: netstat -ano | findstr :${port}`
          : `Check with: ss -ltnp 'sport = :${port}' or lsof -iTCP:${port}`),
    );
  }

  if (problems.length > 0) {
    throw new Error(`GrowServer cannot start, required port(s) are not available:\n${problems.join("\n")}`);
  }
}
