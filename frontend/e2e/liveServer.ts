import { type ChildProcess, spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";

const ROOT_DIR = path.resolve(import.meta.dirname, "..", "..");
const SLEEP = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitForUrl(url: string, timeoutMs = 20_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // Retry until ready
    }
    await SLEEP(200);
  }
  throw new Error(`Timed out waiting for ${url}`);
}

export interface LiveStackHandle {
  baseUrl: string;
  adminToken: string;
  stop: () => Promise<void>;
}

/**
 * Starts the real Python gateway server (`server.py`) in simulated mode paired
 * with an HTTP reverse proxy routing `/api`, `/healthz`, `/metrics`, `/v1` to Python
 * and all SPA static asset requests to the Vite preview server on `frontendOrigin`.
 */
export async function startLiveGatewayStack(
  frontendOrigin = "http://127.0.0.1:4178",
): Promise<LiveStackHandle> {
  const venvPython = path.join(ROOT_DIR, ".venv", "bin", "python");
  const pythonBin = fs.existsSync(venvPython) ? venvPython : "python3";
  const adminToken = "e2e-admin-secret";
  const apiPort = 8029;
  const proxyPort = 4180;

  const backendProc: ChildProcess = spawn(pythonBin, ["server.py", String(apiPort)], {
    cwd: ROOT_DIR,
    env: { ...process.env, GATEWAY_ADMIN_TOKEN: adminToken },
    stdio: ["ignore", "pipe", "pipe"],
  });

  let backendLogs = "";
  backendProc.stdout?.on("data", (d: Buffer) => {
    backendLogs += d.toString();
  });
  backendProc.stderr?.on("data", (d: Buffer) => {
    backendLogs += d.toString();
  });

  const frontendUrl = new URL(frontendOrigin);
  const proxyServer = http.createServer((req, res) => {
    const reqUrl = req.url ?? "/";
    const isApi =
      reqUrl.startsWith("/api") ||
      reqUrl.startsWith("/healthz") ||
      reqUrl.startsWith("/metrics") ||
      reqUrl.startsWith("/v1");
    const targetPort = isApi ? apiPort : Number(frontendUrl.port || 4178);
    const proxyReq = http.request(
      {
        host: "127.0.0.1",
        port: targetPort,
        path: reqUrl,
        method: req.method,
        headers: req.headers,
      },
      (proxyRes) => {
        res.writeHead(proxyRes.statusCode ?? 502, proxyRes.headers);
        proxyRes.pipe(res);
      },
    );
    proxyReq.on("error", (err) => {
      res.writeHead(502);
      res.end(String(err));
    });
    req.pipe(proxyReq);
  });

  await new Promise<void>((resolve) => {
    proxyServer.listen(proxyPort, "127.0.0.1", resolve);
  });

  try {
    await waitForUrl(`http://127.0.0.1:${String(apiPort)}/healthz`);
    await waitForUrl(`http://127.0.0.1:${String(proxyPort)}/healthz`);
  } catch (err) {
    proxyServer.close();
    backendProc.kill("SIGKILL");
    throw new Error(
      `Failed starting live gateway backend: ${err instanceof Error ? err.message : String(err)}\nLogs:\n${backendLogs}`,
    );
  }

  return {
    baseUrl: `http://127.0.0.1:${String(proxyPort)}`,
    adminToken,
    stop: async () => {
      await new Promise<void>((resolve) => {
        proxyServer.close(() => {
          resolve();
        });
      });
      backendProc.kill("SIGTERM");
      await SLEEP(150);
      if (backendProc.exitCode === null) {
        backendProc.kill("SIGKILL");
      }
    },
  };
}
