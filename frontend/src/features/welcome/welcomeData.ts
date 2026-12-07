/**
 * Benchmark metrics strictly sourced from `eval/results.json` (simulated mode).
 * Every figure rendered on /welcome carries an explicit "simulated" label.
 */

export const SIMULATED_BENCHMARK = {
  nRequests: 3000,
  nUniquePhrasings: 2327,
  shareEasyPct: 54.6,
  baselineLarge: {
    costPer1kUsd: "$5.23",
    costRangeUsd: "$4.62–$5.64",
    accuracyPct: "95.3%",
    p50Ms: "3,424 ms",
    p95Ms: "7,512 ms",
  },
  routerCacheNoGuard: {
    costPer1kUsd: "$0.17",
    accuracyPct: "53.9%",
    wrongCacheHitsMean: "1,300",
    singleSeedWrongHitsAt080: 1167,
    singleSeedAccuracyAt080Pct: "58.5%",
    cacheHitRatePct: "95.0%",
  },
  routerCacheSlotGuard: {
    costPer1kUsd: "$0.53",
    costRangeUsd: "$0.46–$0.58",
    savingsPct: "90%",
    accuracyPct: "95.1%",
    singleSeedAccuracyAt080Pct: "95.4%",
    p50Ms: "4.1 ms",
    singleSeedHitRateAt080Pct: "86.7%",
    cacheHitRatePct: "87.1%",
    wrongCacheHits: 0,
  },
  warmup: [
    { requests: "100", hitRatePct: "34.0%" },
    { requests: "1,000", hitRatePct: "74.0%" },
    { requests: "3,000", hitRatePct: "86.7%" },
  ],
  nearMissExample: {
    cachedPrompt: "How much does Pro cost per month?",
    incomingPrompt: "hey team, how much does free cost per month thank you!",
    similarity: "0.844",
    pairCosineExampleIncoming: "Quick one: How many API calls per day on Team thx",
    pairCosineExampleCached: "how many api calls per day on pro (asking for my manager)",
    pairCosineSimilarity: "0.849",
  },
  routerTrainingV3: {
    valAccuracyPct: "94.7%",
    valBrierCalibrated: "0.0089",
    testAccuracyPct: "78.4%",
    testCount: 37,
    hardSentToSmall: 0,
  },
} as const;

export interface LandingFeatureSpec {
  id: "cache" | "guard" | "router";
  eyebrow: string;
  title: string;
  streamLabel: string;
  metricBadge: string;
  description: string;
  bullets: string[];
}

export const LANDING_FEATURES: LandingFeatureSpec[] = [
  {
    id: "cache",
    eyebrow: "01 · Singleflight Vector Cache",
    title: "Semantic Cache",
    streamLabel: "Cache stream · 4.1 ms p50 (simulated)",
    metricBadge: "87.1% simulated hit rate",
    description:
      "Serve repeated and paraphrased prompts straight from an in-memory or Redis Stack HNSW vector store without waking a downstream model.",
    bullets: [
      "Warmup hits climb from 34.0% at 100 prompts to 74.0% at 1,000 and 86.7% at 3,000 (simulated)",
      "Singleflight coalescing collapses parallel bursts onto one upstream execution",
      "Per-tenant @namespace pre-filtering prevents cross-tenant cache bleed",
    ],
  },
  {
    id: "guard",
    eyebrow: "02 · Structural Verification Gate",
    title: "Slot Guard",
    streamLabel: "Prism gate · 0 wrong hits (simulated)",
    metricBadge: "1,300 → 0 simulated errors",
    description:
      "High embedding similarity alone corrupts factual answers. Slot Guard checks plans, numbers, units, negation, and upgrade direction before any cached reply leaves.",
    bullets: [
      "Blocks 0.844–0.849 near-misses like Pro vs Free or Team vs Pro before reuse (simulated)",
      "Cuts single-seed th=0.80 cache errors from 1,167 down to 0 while keeping 95.4% accuracy (simulated)",
      "Pydantic-validated YAML domain slot schemas compile cleanly at startup",
    ],
  },
  {
    id: "router",
    eyebrow: "03 · Calibrated Utility Router",
    title: "Cost-Aware Router",
    streamLabel: "Small & Large streams · 95.1% acc (simulated)",
    metricBadge: "$5.23 → $0.53 / 1k (simulated)",
    description:
      "Platt-calibrated difficulty estimation and utility scoring steer straightforward lookups to fast small models while reserving flagship tiers for complex reasoning.",
    bullets: [
      "94.7% validation accuracy (0.0089 calibrated Brier) and 0 hard prompts misrouted to small on held-out test split (simulated)",
      "OpenAI-compatible /v1/chat/completions proxy with model='auto' and SSE streaming",
      "Automatic circuit breakers, Retry-After backoff, and deadline budgets",
    ],
  },
];

export interface StoryStageSpec {
  id: "cache" | "guard" | "router" | "model";
  step: string;
  title: string;
  streamTarget: "cache" | "small" | "large";
  badge: string;
  telemetry: string;
  summary: string;
}

export const STORY_STAGES: StoryStageSpec[] = [
  {
    id: "cache",
    step: "Stage 01 · Cache",
    title: "Vector lookup finds a near-neighbor candidate",
    streamTarget: "cache",
    badge: "sim 0.849 · candidate",
    telemetry: "Incoming: “Quick one: How many API calls per day on Team thx”",
    summary:
      "The gateway embeds the incoming prompt and retrieves the top semantic match cached earlier for Pro (“how many api calls per day on pro…”).",
  },
  {
    id: "guard",
    step: "Stage 02 · Guard",
    title: "Slot Guard catches the Pro vs Team entity swap",
    streamTarget: "small",
    badge: "blocked near-miss",
    telemetry: "Slot diff: cached {plan: pro} ≠ request {plan: team} · 0 wrong hits (simulated)",
    summary:
      "Even above the similarity threshold, returning Pro quota limits for a Team user would be dead wrong—so the lens deflects reuse.",
  },
  {
    id: "router",
    step: "Stage 03 · Router",
    title: "Utility router refracts the miss to the fast small tier",
    streamTarget: "small",
    badge: "small tier · utility route",
    telemetry:
      "Calibrated P(hard) below escalation threshold · $0.53/1k avg gateway spend (simulated)",
    summary:
      "With caching blocked for safety, the calibrated router evaluates task difficulty and spares an expensive $5.23/1k flagship call.",
  },
  {
    id: "model",
    step: "Stage 04 · Model",
    title: "Resilient execution responds and warms the Team slot",
    streamTarget: "large",
    badge: "validated & cached",
    telemetry: "Next exact or paraphrased Team prompt hits cache in 4.1 ms p50 (simulated)",
    summary:
      "Future Team queries match both semantic vector and Team slot signature cleanly—delivering 95.1% accuracy across 3,000 simulated prompts.",
  },
];

export interface SelfHostedOptionSpec {
  id: string;
  title: string;
  badge: string;
  description: string;
  command: string;
  highlights: string[];
}

export const SELF_HOSTED_OPTIONS: SelfHostedOptionSpec[] = [
  {
    id: "docker",
    title: "Docker Compose Stack",
    badge: "Zero API keys in simulated mode",
    description:
      "Spin up FastAPI gateway + UI, Redis Stack HNSW cache, Prometheus scraping, and a provisioned Grafana dashboard in one command.",
    command: "docker compose up --build",
    highlights: [
      "Non-root multi-stage container serving built Vite SPA at :8000",
      "RediSearch HNSW cache + SQLite/PostgreSQL async logging",
      "Provisioned Grafana metrics dashboard at :3000",
    ],
  },
  {
    id: "python",
    title: "Local Python + OpenAI SDK",
    badge: "$0 self-hosted · Open source",
    description:
      "Install from source, point any OpenAI SDK client to base_url='http://127.0.0.1:8000/v1', and keep spend caps and tenant logs on your own hardware.",
    command: `pip install -e . && cp .env.example .env && python server.py`,
    highlights: [
      "OpenAI /v1/chat/completions proxy with model='auto' and SSE",
      "Works with Ollama local weights or any OpenAI-compatible API",
      "PII/secret bypass, SHA-256 tenant keys, and thumbs-down quarantine",
    ],
  },
];

export interface FaqItemSpec {
  question: string;
  answer: string;
}

export const LANDING_FAQ: FaqItemSpec[] = [
  {
    question: "Why does semantic caching alone return wrong answers?",
    answer:
      "Opposite or sibling queries look identical to cosine similarity. In our 3,000-request simulated SaaS benchmark (eval/results.json), naive semantic caching at threshold 0.80 averaged 1,300 wrong hits across 10 seeds (53.9% accuracy). Enabling Slot Guard cuts wrong cache hits to 0 while maintaining 95.1% accuracy and 87.1% simulated hit rate.",
  },
  {
    question: "Are these benchmark numbers from live commercial LLMs?",
    answer:
      "All numbers shown on this page are simulated figures from eval/results.json (10-seed simulated SaaS benchmark across 3,000 Zipf prompts using synthetic latency/accuracy profiles and a 10x small/large model price ratio). Real-world accuracy and cache recall vary by domain, embedder, and live model providers.",
  },
  {
    question: "Do I have to rewrite my application to adopt the gateway?",
    answer:
      "No. Point any OpenAI SDK client at http://127.0.0.1:8000/v1 with model='auto' for standard chat completions and SSE streaming, or call POST /api/ask directly.",
  },
  {
    question: "What does it cost to run in production?",
    answer:
      "The gateway itself is free, open-source, and self-hosted under your own infrastructure—you pay zero per-token proxy markup beyond whatever upstream Ollama or OpenAI-compatible API bills you choose to configure.",
  },
];
