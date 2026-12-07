import fs from "node:fs";
import os from "node:os";
import { defineConfig } from "@playwright/test";

const macChrome = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const defaultExecutablePath =
  process.env.PLAYWRIGHT_CHROME_PATH ??
  (os.platform() === "darwin" && fs.existsSync(macChrome) ? macChrome : undefined);

export default defineConfig({
  testDir: "./e2e",
  snapshotPathTemplate: "{testDir}/snapshots/{arg}{ext}",
  timeout: 60_000,
  fullyParallel: false,
  workers: 1,
  expect: {
    toHaveScreenshot: {
      maxDiffPixelRatio: 0.06,
      animations: "disabled",
    },
  },
  use: {
    baseURL: process.env.PLAYWRIGHT_BASE_URL ?? "http://127.0.0.1:4178",
    headless: true,
    launchOptions: {
      ...(defaultExecutablePath ? { executablePath: defaultExecutablePath } : {}),
      args: ["--no-sandbox", "--use-gl=angle", "--use-angle=metal"],
    },
  },
  webServer: process.env.PLAYWRIGHT_BASE_URL
    ? undefined
    : {
        command: "npm run preview -- --host 127.0.0.1 --port 4178 --strictPort",
        port: 4178,
        reuseExistingServer: !process.env.CI,
        timeout: 30_000,
      },
});
