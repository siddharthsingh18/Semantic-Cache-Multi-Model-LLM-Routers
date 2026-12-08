import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";

const PORT = Number(process.env.LHCI_PORT || 4179);
const HOST = "127.0.0.1";
const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DIST_DIR = path.join(ROOT_DIR, "dist");

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ico": "image/x-icon",
};

const COMPRESSIBLE_EXTS = new Set([".html", ".js", ".css", ".json", ".webmanifest", ".svg"]);
const gzipCache = new Map();

const SAMPLE_STATS = {
  n: 300,
  cost: 0.53,
  baseline: 5.23,
  baseline_cost_estimated: false,
  savings: 0.8986,
  hit_rate: 0.87,
  p50: 4,
  p95: 280,
  accuracy: 0.951,
  split: { cache: 261, small: 24, large: 15 },
  wrong_cache_hits: 0,
  blocked: 14,
  cache_errors: 0,
  cum_cost: [0.05, 0.21, 0.39, 0.53],
  cum_base: [1.1, 2.4, 3.8, 5.23],
  latencies: [3, 4, 8, 22, 180, 280, 1200],
  guard: true,
};

const SAMPLE_LOG = [
  {
    question: "What is the price of the Pro plan?",
    qid: "q1",
    difficulty: "easy",
    ts: 1700000001,
    response_id: "r-cache",
    cache_entry_id: "e1",
    tenant_id: "default",
    model: "cache",
    provider_model: null,
    finish_reason: "stop",
    answer: "Pro is $20/mo.",
    correct: true,
    cost_usd: 0,
    baseline_cost_usd: 0.004,
    baseline_cost_estimated: false,
    tokens_estimated: false,
    latency_ms: 4,
    input_tokens: 0,
    output_tokens: 20,
    cache_hit: true,
    wrong_cache_hit: false,
    attempts: [],
    cache_similarity: 0.96,
    cache_reason: "hit",
    cached_from: "Pro plan pricing?",
  },
  {
    question: "Recommend a plan for 15 users needing 150 GB and SSO.",
    qid: "q2",
    difficulty: "hard",
    ts: 1700000002,
    response_id: "r-guard",
    cache_entry_id: null,
    tenant_id: "default",
    model: "small",
    provider_model: "llama3.2:3b",
    finish_reason: "stop",
    answer: "Team fits 15 users with SSO.",
    correct: false,
    cost_usd: 0.0004,
    baseline_cost_usd: 0.004,
    baseline_cost_estimated: false,
    tokens_estimated: false,
    latency_ms: 210,
    input_tokens: 660,
    output_tokens: 25,
    cache_hit: false,
    wrong_cache_hit: false,
    attempts: [],
    p_hard: 0.14,
    cache_similarity: 0.91,
    cache_reason: "blocked by slot guard",
  },
];

const SAMPLE_EXAMPLES = [
  "What is the price of the Pro plan?",
  "Recommend a plan for 15 users needing 150 GB and SSO.",
];

const server = http.createServer((req, res) => {
  const urlPath = new URL(req.url || "/", `http://${HOST}:${String(PORT)}`).pathname;

  if (urlPath === "/healthz") {
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ status: "ok", mode: "simulated", guard: true }));
    return;
  }
  if (urlPath === "/api/stats") {
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify(SAMPLE_STATS));
    return;
  }
  if (urlPath === "/api/log") {
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify(SAMPLE_LOG));
    return;
  }
  if (urlPath === "/api/examples") {
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify(SAMPLE_EXAMPLES));
    return;
  }

  const safeRel = path.normalize(urlPath).replace(/^(\.\.[/\\])+/, "");
  let filePath = path.join(DIST_DIR, safeRel === "/" ? "index.html" : safeRel);
  if (!filePath.startsWith(DIST_DIR)) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }

  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    filePath = path.join(DIST_DIR, "index.html");
  }

  const ext = path.extname(filePath);
  const contentType = MIME_TYPES[ext] || "application/octet-stream";
  const cacheControl = urlPath.startsWith("/assets/")
    ? "public, max-age=31536000, immutable"
    : "no-cache";

  const acceptsGzip = String(req.headers["accept-encoding"] || "").includes("gzip");
  if (acceptsGzip && COMPRESSIBLE_EXTS.has(ext)) {
    let gz = gzipCache.get(filePath);
    if (!gz) {
      gz = zlib.gzipSync(fs.readFileSync(filePath), { level: zlib.constants.Z_BEST_COMPRESSION });
      gzipCache.set(filePath, gz);
    }
    res.writeHead(200, {
      "Content-Type": contentType,
      "Content-Encoding": "gzip",
      Vary: "Accept-Encoding",
      "Cache-Control": cacheControl,
    });
    res.end(gz);
    return;
  }

  res.writeHead(200, {
    "Content-Type": contentType,
    "Cache-Control": cacheControl,
  });
  fs.createReadStream(filePath).pipe(res);
});

server.listen(PORT, HOST, () => {
  console.log(`Listening on http://${HOST}:${String(PORT)}`);
});
