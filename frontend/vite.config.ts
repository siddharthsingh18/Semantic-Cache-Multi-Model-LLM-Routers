/// <reference types="vitest/config" />
import path from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [
    react(),
    {
      name: "welcome-dev-rewrite",
      configureServer(server) {
        server.middlewares.use((req, _res, next) => {
          if (req.url === "/welcome" || req.url === "/welcome/") {
            req.url = "/welcome.html";
          }
          next();
        });
      },
    },
    {
      name: "inline-entry-css",
      apply: "build",
      enforce: "post",
      transformIndexHtml(html, ctx) {
        if (!ctx.bundle) return html;
        const preloads: string[] = [];
        for (const [key] of Object.entries(ctx.bundle)) {
          if (
            (key.includes("inter-latin-400-normal-") && key.endsWith(".woff2")) ||
            (key.includes("fraunces-latin-full-normal-") && key.endsWith(".woff2"))
          ) {
            preloads.push(`<link rel="preload" as="font" type="font/woff2" crossorigin href="/${key}">`);
          }
        }
        let nextHtml = html;
        if (preloads.length > 0) {
          nextHtml = nextHtml.replace("</head>", `    ${preloads.join("\n    ")}\n  </head>`);
        }
        return nextHtml.replace(
          /<link rel="stylesheet" crossorigin href="\/assets\/([^"]+\.css)">\s*/g,
          (full, fileName: string) => {
            const asset = ctx.bundle?.[path.posix.join("assets", fileName)];
            if (asset && asset.type === "asset" && typeof asset.source === "string") {
              return `<style>${asset.source}</style>\n    `;
            }
            return full;
          },
        );
      },
    },
  ],
  worker: {
    format: "es",
  },
  build: {
    rollupOptions: {
      input: {
        main: path.resolve(import.meta.dirname, "index.html"),
        welcome: path.resolve(import.meta.dirname, "welcome.html"),
      },
      output: {
        manualChunks(id) {
          if (
            id.includes("node_modules/react/") ||
            id.includes("node_modules/react-dom/") ||
            id.includes("node_modules/react-router")
          ) {
            return "vendor-react";
          }
          if (
            id.includes("node_modules/@tanstack/react-query") ||
            id.includes("node_modules/zod")
          ) {
            return "vendor-data";
          }
          return undefined;
        },
      },
    },
  },
  server: {
    host: "127.0.0.1",
    port: 5173,
    proxy: {
      "/api": {
        target: "http://127.0.0.1:8000",
        changeOrigin: true,
      },
      "/v1": {
        target: "http://127.0.0.1:8000",
        changeOrigin: true,
      },
      "/healthz": {
        target: "http://127.0.0.1:8000",
        changeOrigin: true,
      },
      "/metrics": {
        target: "http://127.0.0.1:8000",
        changeOrigin: true,
      },
    },
  },
  test: {
    environment: "jsdom",
    globals: true,
    include: ["src/**/*.test.{ts,tsx}"],
    setupFiles: "./src/lib/testSetup.ts",
    css: true,
  },
});
