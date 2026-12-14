import { existsSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { defineConfig } from "@playwright/test";

function resolveChromiumExecutable(): string | undefined {
  if (process.env.CI) return undefined;
  const candidates = [
    path.join(
      homedir(),
      "Library/Caches/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-mac-arm64/chrome-headless-shell",
    ),
    path.join(
      homedir(),
      "Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing",
    ),
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  ];
  return candidates.find((p) => existsSync(p));
}

function resolvePythonBin(): string {
  const venvPy = path.resolve(process.cwd(), "..", ".venv", "bin", "python");
  return existsSync(venvPy) ? venvPy : "python3";
}

const executablePath = resolveChromiumExecutable();

export default defineConfig({
  testDir: "./e2e",
  snapshotPathTemplate: "{testDir}/snapshots/{arg}{ext}",
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  timeout: 45_000,
  use: {
    baseURL: "http://127.0.0.1:18120",
    trace: "retain-on-failure",
    launchOptions: executablePath ? { executablePath } : undefined,
  },
  webServer: {
    command: `${resolvePythonBin()} server.py 18120`,
    cwd: path.resolve(process.cwd(), ".."),
    url: "http://127.0.0.1:18120/healthz",
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
    env: {
      ...process.env,
      GATEWAY_ADMIN_TOKEN: "e2e-admin-token",
      GATEWAY_REQUIRE_AUTH: "false",
    },
  },
});
