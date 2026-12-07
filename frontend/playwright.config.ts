import { defineConfig } from "@playwright/test";

const env =
  (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env ?? {};

export default defineConfig({
  testDir: "./e2e",
  timeout: 45_000,
  fullyParallel: false,
  workers: 1,
  use: {
    baseURL: env.PLAYWRIGHT_BASE_URL ?? "http://127.0.0.1:4178",
    headless: true,
    launchOptions: {
      executablePath:
        env.PLAYWRIGHT_CHROME_PATH ??
        "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      args: ["--no-sandbox", "--use-gl=angle", "--use-angle=metal"],
    },
  },
  webServer: env.PLAYWRIGHT_BASE_URL
    ? undefined
    : {
        command: "npm run preview -- --host 127.0.0.1 --port 4178 --strictPort",
        port: 4178,
        reuseExistingServer: !env.CI,
        timeout: 30_000,
      },
});
