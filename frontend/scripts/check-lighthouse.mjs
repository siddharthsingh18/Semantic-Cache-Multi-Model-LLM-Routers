import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

/**
 * Runs multi-run Lighthouse CI budget audit on `/` (mobile emulated profile) asserting:
 * - Median Performance >= 95
 * - Median Accessibility >= 95
 * - Median LCP <= 2,500 ms
 */

const MIN_PERFORMANCE = 95;
const MIN_ACCESSIBILITY = 95;
const MAX_MEDIAN_LCP_MS = 2500;
const RUNS = Math.max(1, Number.parseInt(process.env.LIGHTHOUSE_RUNS || "3", 10) || 3);

function findChromePath() {
  if (process.env.CHROME_PATH && fs.existsSync(process.env.CHROME_PATH)) {
    return process.env.CHROME_PATH;
  }
  const systemChrome = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
  if (fs.existsSync(systemChrome)) {
    return systemChrome;
  }
  const cacheDir = path.join(process.env.HOME || "", "Library/Caches/ms-playwright");
  const linuxCacheDir = path.join(process.env.HOME || "", ".cache/ms-playwright");
  for (const base of [cacheDir, linuxCacheDir]) {
    if (!fs.existsSync(base)) continue;
    const dirs = fs
      .readdirSync(base)
      .filter((d) => d.startsWith("chromium"))
      .sort()
      .reverse();
    for (const d of dirs) {
      for (const rel of [
        ["chrome-linux64", "chrome"],
        ["chrome-linux", "chrome"],
        ["chrome-headless-shell-linux64", "chrome-headless-shell"],
        ["chrome-mac", "Chromium.app", "Contents", "MacOS", "Chromium"],
        ["chrome-headless-shell-mac-arm64", "chrome-headless-shell"],
      ]) {
        const candidate = path.join(base, d, ...rel);
        if (fs.existsSync(candidate)) return candidate;
      }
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

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

const repoRoot = path.resolve(process.cwd(), "..");
const uvicorn = path.join(repoRoot, ".venv/bin/uvicorn");
const port = process.env.LIGHTHOUSE_PORT || "18130";
const logPath = `/tmp/oriel-lhci-${Date.now()}.jsonl`;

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
  const perfs = [];
  const a11ys = [];
  const lcpsMs = [];
  const clss = [];

  for (let r = 0; r < RUNS; r += 1) {
    const outJson = `/tmp/oriel-lhci-report-${Date.now()}-${r}.json`;
    try {
      execFileSync(
        lhBin,
        [
          `http://127.0.0.1:${port}/`,
          "--only-categories=performance,accessibility",
          "--output=json",
          `--output-path=${outJson}`,
          "--quiet",
          "--chrome-flags=--headless=new --no-sandbox",
        ],
        {
          stdio: "inherit",
          env: {
            ...process.env,
            ...(chromePath ? { CHROME_PATH: chromePath } : {}),
          },
        },
      );

      const report = JSON.parse(fs.readFileSync(outJson, "utf8"));
      const perf = Math.round((report.categories?.performance?.score ?? 0) * 100);
      const a11y = Math.round((report.categories?.accessibility?.score ?? 0) * 100);
      const lcpMs = Math.round(report.audits?.["largest-contentful-paint"]?.numericValue ?? 0);
      const cls = Number(
        (report.audits?.["cumulative-layout-shift"]?.numericValue ?? 0).toFixed(4),
      );
      perfs.push(perf);
      a11ys.push(a11y);
      lcpsMs.push(lcpMs);
      clss.push(cls);
      console.log(
        `Lighthouse run ${r + 1}/${RUNS} -> Perf: ${perf}, A11y: ${a11y}, LCP: ${lcpMs} ms, CLS: ${cls}`,
      );
    } finally {
      fs.rmSync(outJson, { force: true });
    }
  }

  const medPerf = median(perfs);
  const medA11y = median(a11ys);
  const medLcp = median(lcpsMs);
  const medCls = median(clss);

  console.log(
    `Lighthouse median (${RUNS} runs) -> Performance: ${medPerf}, Accessibility: ${medA11y}, LCP: ${medLcp} ms, CLS: ${medCls}`,
  );

  if (process.env.LIGHTHOUSE_SUMMARY_PATH) {
    fs.mkdirSync(path.dirname(process.env.LIGHTHOUSE_SUMMARY_PATH), { recursive: true });
    fs.writeFileSync(
      process.env.LIGHTHOUSE_SUMMARY_PATH,
      JSON.stringify(
        {
          runs: RUNS,
          medianPerf: medPerf,
          medianA11y: medA11y,
          medianLcpMs: medLcp,
          medianCls: medCls,
          perRun: { perfs, a11ys, lcpsMs, clss },
        },
        null,
        2,
      ) + "\n",
    );
  }

  if (medPerf < MIN_PERFORMANCE || medA11y < MIN_ACCESSIBILITY || medLcp > MAX_MEDIAN_LCP_MS) {
    throw new Error(
      `Lighthouse budget failed (Perf ${medPerf} < ${MIN_PERFORMANCE}, A11y ${medA11y} < ${MIN_ACCESSIBILITY}, or LCP ${medLcp} ms > ${MAX_MEDIAN_LCP_MS} ms)`,
    );
  }
} finally {
  srv.kill("SIGTERM");
  fs.rmSync(logPath, { force: true });
}
