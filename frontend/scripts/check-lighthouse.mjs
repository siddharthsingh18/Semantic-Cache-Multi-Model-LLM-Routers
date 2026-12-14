import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

/**
 * Runs Lighthouse CI budget audit on `/` (mobile emulated profile) asserting
 * Performance >= 95 and Accessibility >= 95 against the built frontend bundle.
 */

const MIN_PERFORMANCE = 95;
const MIN_ACCESSIBILITY = 95;

function findChromePath() {
  if (process.env.CHROME_PATH && fs.existsSync(process.env.CHROME_PATH)) {
    return process.env.CHROME_PATH;
  }
  const cacheDir = path.join(process.env.HOME || "", "Library/Caches/ms-playwright");
  if (fs.existsSync(cacheDir)) {
    const dirs = fs
      .readdirSync(cacheDir)
      .filter((d) => d.startsWith("chromium"))
      .sort()
      .reverse();
    for (const d of dirs) {
      const a = path.join(cacheDir, d, "chrome-headless-shell-mac-arm64", "chrome-headless-shell");
      if (fs.existsSync(a)) return a;
      const b = path.join(cacheDir, d, "chrome-linux", "chrome");
      if (fs.existsSync(b)) return b;
    }
  }
  return undefined;
}

function findLighthouseBin() {
  if (process.env.LIGHTHOUSE_BIN && fs.existsSync(process.env.LIGHTHOUSE_BIN)) {
    return process.env.LIGHTHOUSE_BIN;
  }
  const npxRoot = path.join(process.env.HOME || "", ".npm/_npx");
  if (fs.existsSync(npxRoot)) {
    for (const dir of fs.readdirSync(npxRoot)) {
      const candidate = path.join(npxRoot, dir, "node_modules/.bin/lighthouse");
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  return "lighthouse";
}

const repoRoot = path.resolve(process.cwd(), "..");
const uvicorn = path.join(repoRoot, ".venv/bin/uvicorn");
const port = "18130";
const logPath = `/tmp/oriel-lhci-${Date.now()}.jsonl`;
const outJson = `/tmp/oriel-lhci-report-${Date.now()}.json`;

const srv = spawn(uvicorn, ["server:app", "--host", "127.0.0.1", "--port", port], {
  cwd: repoRoot,
  env: {
    ...process.env,
    GATEWAY_ADMIN_TOKEN: "lhci-secret",
    GATEWAY_MODE: "simulated",
    GATEWAY_LOG_PATH: logPath,
  },
  stdio: "ignore",
});

try {
  let healthy = false;
  for (let i = 0; i < 60; i += 1) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/healthz`);
      if (r.ok) {
        healthy = true;
        break;
      }
    } catch {
      // Wait for server boot
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  if (!healthy) {
    throw new Error("Gateway server failed to boot for Lighthouse check");
  }

  const lhBin = findLighthouseBin();
  const chromePath = findChromePath();
  const args = [
    `http://127.0.0.1:${port}/`,
    "--only-categories=performance,accessibility",
    "--output=json",
    `--output-path=${outJson}`,
    "--quiet",
    `--chrome-flags=--headless=new --no-sandbox`,
  ];

  execFileSync(lhBin, args, {
    stdio: "inherit",
    env: {
      ...process.env,
      ...(chromePath ? { CHROME_PATH: chromePath } : {}),
    },
  });

  const report = JSON.parse(fs.readFileSync(outJson, "utf8"));
  const perf = Math.round((report.categories?.performance?.score ?? 0) * 100);
  const a11y = Math.round((report.categories?.accessibility?.score ?? 0) * 100);
  const lcp = report.audits?.["largest-contentful-paint"]?.displayValue ?? "n/a";
  const cls = report.audits?.["cumulative-layout-shift"]?.displayValue ?? "n/a";

  console.log(
    `Lighthouse mobile / -> Performance: ${perf}, Accessibility: ${a11y}, LCP: ${lcp}, CLS: ${cls}`,
  );

  if (perf < MIN_PERFORMANCE || a11y < MIN_ACCESSIBILITY) {
    throw new Error(
      `Lighthouse budget failed (Perf ${perf} < ${MIN_PERFORMANCE} or A11y ${a11y} < ${MIN_ACCESSIBILITY})`,
    );
  }
} finally {
  srv.kill("SIGTERM");
  fs.rmSync(logPath, { force: true });
  fs.rmSync(outJson, { force: true });
}
