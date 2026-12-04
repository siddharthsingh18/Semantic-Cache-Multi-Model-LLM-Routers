# Engineering & Architecture Interview Guide (20 Questions)

Honest, code-grounded answers covering why this gateway exists, what works, where shortcuts live, and what fails at scale.

---

### 1. Why build a custom gateway and semantic cache instead of using LiteLLM, Portkey, or GPTCache?
Existing gateways focus on provider proxying and exact-match/vanilla vector caching:
- **Vanilla vector caches fail silently on entity swaps:** `"How many API calls per day on Pro?"` and `"How many API calls per day on Team?"` have `0.9524` TF-IDF cosine similarity. Without a domain-specific structured slot guard (`domains/*/slots.yaml`), a generic semantic cache serves the wrong plan's answer (`1,300` wrong hits mean in simulated 3k runs; `75–80` wrong hits on `162` held-out pairs).
- **Composable control across cache, guard, router, resilience, and privacy:** Building `Gateway` cleanly decoupled from `SimulatedEvaluator` let us test non-trivial invariants—e.g., never switching models after SSE headers flush a first token, tying `tenant_id` solely to hashed API keys rather than request headers, and plugging custom `CacheStore`/`Embedder` protocols without monkeypatching an external SDK.
- **When you SHOULD use an off-the-shelf gateway:** If you mostly need OAuth/provider format translation across 30+ commercial vendors and don't care about domain-entity semantic cache safety, LiteLLM or a managed proxy avoids maintaining boilerplate adapter code.

### 2. How are false cache hits bounded, and can the gateway guarantee zero false hits?
No system without full NLU equivalence checking can guarantee strictly zero false hits across arbitrary phrasing, so false hits are **bounded in layers**:
1. **Strict namespace pre-filtering (`build_namespace`):** SHA-256 of `(tenant_id, system_prompt_hash, model_policy, deterministic_params, embedder_version)` isolates unrelated contexts before cosine search runs.
2. **Threshold + `top_k` vector filtering:** Candidates below `cache.threshold` (`0.80` default) miss immediately; only the top `k` (`5` default) candidates enter guard evaluation.
3. **Structured slot guard (`SlotExtractor` + `slots_compatible`):** Requires exact match on extracted entities (with aliases and `exclude_patterns`), ordered pairs (`from`/`to`), normalized quantities (`Decimal`, e.g., `1 TB == 1000 GB`), intents, negations, and significant OOV words (`vocab`).
4. **Refusal / PII / non-deterministic exclusion + quarantine:** Non-deterministic (`temperature != 0` / `n > 1`), PII-containing, empty, truncated (`finish_reason == "length"`), or refusal responses never enter the cache, and `/api/feedback` + `/api/admin/purge` delete bad entries post-hoc.
- **Measured bound & honest gap:** On `eval/pairs.jsonl` (`n=162` held-out), the guard cuts wrong hits from `75 -> 0` with `tfidf` (`P=1.000`, `R=0.183`), and from `80 -> 15` with `all-MiniLM-L6-v2` (`P=0.769`, `R=0.610`)—showing that when dense embeddings bridge synonyms outside configured YAML rules (such as subtle `extra_condition` differences), some false hits still slip through.

### 3. What breaks first at 100× traffic (`~100k req/s` or `100×` concurrent load on this deployment)?
Measured loopback capacity already degrades on a single `uvicorn` worker between `c=16` (`1,120.6 req/s`, `41.16 ms` p95) and `c=64` (`543.7 req/s`, `339.97 ms` p95). At `100×`:
1. **Event-loop starvation on CPU work:** Synchronous TF-IDF math, `SlotExtractor` regex sweeps, and Luhn/regex PII scanning run directly on the asyncio event loop inside request handlers—starving concurrent sockets until latency spikes or healthchecks time out.
2. **Single-process rate-limit & spend-cap state breaks horizontally:** Running multiple workers or Kubernetes replicas splits `ApiKeyStore._rate_windows` (in-memory `deque` per process) and in-flight `_reservations`, allowing callers to multiply their RPM allowance or overshoot monthly caps by up to `N_workers × in_flight`.
3. **SQLite single-writer lock & log queue drops:** Default `sqlite:///...` serializes writes globally; even switching to PostgreSQL via a single `AsyncLogStore` connection without connection pooling will bottleneck or fill `queue.Queue(maxsize=10_000)` cleanly (incrementing `dropped` metrics silently).
4. **Redis cache write non-atomicity & O(N) matrix scan (InMemory):** `InMemoryCacheStore` performs dense numpy dot products per namespace and isn't shared across pods; `RedisCacheStore.put` does `HSET` + `PEXPIRE` + `ZADD` + `SADD` + `ZPOPMIN` in separate round-trips rather than a single Lua script or pipeline, creating minor eviction races under heavy concurrency.
5. **Process-local quarantine & response map:** `Gateway._responses` (bounded LRU) and `SemanticCache._quarantined` live only inside one worker, so `/api/feedback` quarantine on pod A may hit `"Unknown response_id"` on pod B.

### 4. How did `"hey team"` cause false cache blocks originally, and why didn't you keep `spaCy` to fix it?
`"hey team, how much does Pro cost?"` tripped the substring/word rule matching `"team"` as SaaS plan `team`, extracting `{plan: {pro, team}}` and mismatching `"How much does Pro cost?"` (`{plan: {pro}}`).
- **Fix:** Per-domain `exclude_patterns` in `domains/saas/slots.yaml` exclude conversational greetings (`"hey team"`) and organizational phrases (`"our marketing team"`, `"a team of 15"`, `"part of the team"`) while retaining `"Team plan"` / `"on Team"`.
- **Why not keep `spaCy`?** On `eval/pairs.jsonl`, adding `en_core_web_sm` NER achieved identical accuracy (`0` wrong hits, `18.3%` recall with `tfidf`) while adding heavy startup/memory overhead and slower per-request extraction latency, without fixing domain-specific SaaS nouns anyway.

### 5. Why do you convert `1 TB` to `1000 GB` instead of `1024 GiB`, and how is unit safety enforced?
Storage vendors mix decimal SI (`1 TB = 1000 GB`) and binary IEC (`1 TiB = 1024 GiB`). Hardcoding either silently creates ambiguity or float rounding edge cases (`0.1 + 0.2`).
- We require each domain (`domains/*/slots.yaml`) to declare `unit_convention` explicitly, validate factors with Pydantic at startup (`gateway/slots.py`), and scale with `decimal.Decimal` (`1 TB` == `1000 GB`, normalized string key in slots) so floats never miscompare. If a deployment needs binary `GiB`/`TiB`, it configures them explicitly as distinct unit groups.

### 6. Why did Router `v1` fail (`48.6%` held-out test accuracy) and how did `v3` fix it without overfitting?
In `data/questions.json`, hard multi-step prompts happened to be longer than easy lookups. `v1` included explicit length and cue features, learning `"long question = hard"`. When tested on noisy/padded easy prompts (`"Hi! Our marketing team has been on the Free plan for a while and we were wondering..."`) vs terse hard ones (`"Pro vs Team storage?"`), accuracy collapsed (`60.5%` val, `48.6%` test, `6` hard→small errors).
- `v2` dropped length features (`94.7%` val, `78.4%` test, `0` hard→small).
- `v3` kept n-gram features only and augmented training examples with polite padding wrappers (`290 -> 870` rows), improving probability calibration (`0.0453 -> 0.0392` raw val Brier; `0.0089` calibrated val Brier) and reaching `94.7%` (`4` easy→large, `0` hard→small) across all `75` `test_variants`.
- **Honest catch:** We caught that `train_router.py` originally selected best version on test accuracy; it now selects strictly on `val` splits and fits Platt scaling strictly on `val`.

### 7. Why did your router fail to beat random routing on `GSM8K` + `MMLU`?
On `600` real MIT-licensed prompts labeled via live `qwen2.5:0.5b` and `llama3.2:3b` (`raw_outputs.jsonl`), `y_hard = 1` means *small fails AND large succeeds* (`34.7%` test base rate).
- **Result:** `current_logreg` scored `64.7%` (`$1.498/1k`, `94.0%` large) vs `65.8%` for random routing at the same `94.0%` large share! `embedding_logreg` scored `60.7%` vs `59.7%` random overall, yet trailed random inside each dataset slice (`GSM8K`: `69.3%` vs `70.3%`; `MMLU`: `52.0%` vs `53.3%`). Calibrated test Brier (`0.2262`) barely beat base-rate variance (`0.227`).
- **Root cause:** Unlike templated SaaS intents (`pricing` vs `comparison`), math word problems and MMLU trivia don't contain reliable lexical clues telling a 2-parameter linear head when a `0.5B` model will hallucinate vs a `3B` model succeeding. Real improvement requires task metadata, small-tier self-consistency / logprobs, or a pretrained verifier model.

### 8. Why did Platt scaling beat Isotonic regression on public evaluation, and why did `th=0.50` send 0% to `large`?
Isotonic regression is non-parametric with step-function flexibility, so on `n=150` validation rows it memorized local bumps (`0.2108` val Brier -> `0.2361` test Brier, worse than raw `0.2284`). Two-parameter Platt sigmoid regression preserved generalization (`0.2284 -> 0.2262` test Brier).
- Because the prompt features had weak separability, Platt scaling compressed predicted `P(hard)` near the `30.7%` validation base rate (`[0.22, 0.37]`). Any static cutoff `th=0.50` never triggered, routing `0%` to `large` (`41.3%` acc) until validation-tuned utility thresholds (`0.2768` / `0.2892`) shifted routing below `0.50`.

### 9. Why is the borderline cascade turned OFF by default (`router.cascade.enabled: false`)?
The non-gold `HeuristicVerifier` (`gateway/verifier.py`) checks structural completeness, empty replies, refusals, and hedging language (`"I'm not sure"`, etc.)—never peeking at ground truth.
- On `GSM8K`/`MMLU`, small LLMs fail most often via confident wrong arithmetic or wrong letter choices, not explicit uncertainty (`HeuristicVerifier` flagged only `5/150` outputs).
- On `current_logreg`, cascading *lowered* accuracy (`64.7% -> 63.3%`) while saving negligible spend (`$1.498 -> $1.433/1k`). Even though `embedding_logreg` cut cost at equal accuracy (`60.7%`, `$1.369 -> $1.251/1k`), turning cascade on globally without an LLM-judge or logprob verifier hurts linear routing.

### 10. How does `N`-tier utility routing pick models, and what happens under latency/budget caps?
`UtilityRouter` (`gateway/router.py`) scores every eligible tier using expected quality minus scaled cost: $\text{utility}_i = (1 - p_{\text{hard}}) \cdot q_i(\text{easy}) + p_{\text{hard}} \cdot q_i(\text{hard}) - \lambda \cdot \text{estimated\_cost}_i$.
- Tiers violating `max_latency_ms` (estimated `base_latency_ms + ms_per_output_token * est_out_tokens`), `max_cost_usd`, or remaining cumulative `budget_usd` are filtered out cleanly; if all exceed caps, it gracefully picks the lowest-cost tier so traffic still gets best-effort service unless explicitly rejected upstream by `402`.

### 11. What guarantees apply to streaming SSE error recovery?
In non-streaming `/v1/chat/completions`, upstream timeouts, `429`/`5xx`, empty answers, refusals, or truncated completions (`finish_reason == "length"`) can retry with jittered `Retry-After` backoff or escalate once to the next tier.
- **In SSE streaming (`stream=True`), once the first delta byte is yielded to the client, the gateway strictly forbids switching providers or retrying mid-stream**, preventing stitched/corrupted half-answers from two different models (`test_streaming_never_switches_provider_after_sending_tokens`). Failures *before* emitting the first token can still retry/escalate safely.

### 12. Why implement `singleflight` request coalescing, and what keys coalesce?
When 50 users ask the exact same uncached question concurrently (`test_singleflight_coalesces_50_identical_cache_misses`), hitting all 50 upstream LLM calls wastes `50×` cost and quota.
- `Gateway` groups concurrent cache-eligible misses under an in-process `asyncio.Future` keyed by `(namespace, normalized_question, params)`—distinct `temperature`/`max_tokens`/`n` or different tenants never share a flight. When the leader completes, all waiters receive the answer (`latency` reflects wait time, upstream cost charged once). Non-cacheable/PII requests bypass coalescing so sensitive prompts never share flights.

### 13. Why pre-filter Redis HNSW by `@namespace` instead of post-filtering top-$K$ or running FAISS + SQLite?
Post-filtering top-$K$ global ANN results by `tenant_id` breaks both isolation and recall: if Tenant B dominates the top-$K$ dense neighborhood, filtering afterward returns empty (`0` hits) despite Tenant A having an exact entry. Conversely, per-tenant FAISS indexes fragment memory and cannot handle ephemeral TTL deletions cleanly without index rebuilds.
- Redis Stack (`FT.SEARCH` `(@namespace:{<ns>})=>[KNN K @vec $BLOB]`) pre-filters the HNSW traversal using the indexed `TAG` bitmap inside one query and handles per-entry `PEXPIRE` TTL natively.

### 14. How do you prevent tenant spoofing via headers or request bodies?
When API-key auth is enabled (`GATEWAY_REQUIRE_AUTH=true` or keys exist in `ApiKeyStore`), `server.py` resolves `tenant_id` **exclusively** from the authenticated `KeyRecord` returned by `sha256` lookup in `api_keys`:
- `AskRequest` ignores extra body fields (`extra="ignore"`), `ChatCompletionsRequest` rejects extra body fields (`extra="forbid"`), and both `/api/ask`, `/api/feedback`, and `/v1/chat/completions` completely ignore `X-Tenant-ID` headers when API keys are active (`test_api_key_hashing_auth_failures_tenant_spoofing_and_request_limits`).
- Admin operations (`/api/reset`, `/api/replay`, `/api/admin/purge`) check constant-time `hmac.compare_digest` against `GATEWAY_ADMIN_TOKEN` and reject regular user API keys (`403`).

### 15. How is the monthly spend cap safe under parallel request races?
Checking `spent + est <= cap` before calling the LLM and adding `cost` afterward fails under concurrency: 12 concurrent requests all pass `0.000 + 0.008 <= 0.020` simultaneously and burn `$0.096`.
- `ApiKeyStore` uses an atomic two-phase ledger under `self._lock`:
  1. `reserve_spend(key, est_cost)` checks `settled_spend + sum(active_reservations) + est_cost <= monthly_spend_cap_usd`, using a conservative `1.25×` multiplier from `gw.estimate_request_cost()`. Waiters beyond the cap receive HTTP `402` immediately (`test_per_key_rate_limit_and_concurrent_spend_cap_race`).
  2. `settle_spend(res_id, actual_cost)` runs unconditionally inside `finally` (including inside `sse_stream()` if clients disconnect early), replacing the reservation with exact `cost_usd`.

### 16. Why `sha256` instead of `bcrypt`/`Argon2` for API key hashing?
Password hashing uses slow KDFs (`bcrypt`/`Argon2`) to stop brute-forcing low-entropy human passwords. Gateway API keys are high-entropy random tokens (`>= 128` bits); running `bcrypt` on every API request would waste ~50–100 ms of CPU per call and kill throughput (`< 20 req/s/core` instead of `1,120 req/s`). Fast `sha256` hex digests give sub-microsecond DB lookup without risking dictionary attacks, provided issued tokens use cryptographic randomness (`secrets.token_urlsafe`).

### 17. What can your regex PII/secret filter miss, and why aren't you running a local NER PII model on every call?
`gateway/privacy.py` blocks emails, formatted/international phones, prefixed provider keys (`sk-`, `AIza`, `ghp_`, `AKIA`, `hf_`, `xox*`, Bearer, JWTs, `api_key=...`), and Luhn-validated 13–19 digit cards.
- **What it misses:** Names, street addresses, dates of birth, SSNs/passports, free-text passwords (`my pass is hunter2`), unformatted 10-digit numbers without punctuation, and short/unprefixed internal tokens.
- **Trade-off:** Running a transformer NER detector on every prompt and response adds `~10–50 ms` latency per direction plus hundreds of MBs of RAM. We keep stdlib regexes zero-dependency with strict precision (zero false positives across all `eval` datasets) and pair them with non-deterministic exclusions, quarantine, and admin purge.

### 18. Why build Prometheus exposition with a custom `GatewayMetrics` registry instead of `prometheus_client`?
`GatewayMetrics` (`gateway/telemetry.py`) keeps core package dependencies tiny (`fastapi`, `uvicorn`, `httpx`, `numpy`, `pyyaml`, `opentelemetry-api`) while guaranteeing **low-cardinality enforcement by design**: every counter/histogram method constrains label sets (`tier` truncated cleanly, `errors_total{kind=...}`, zero prompt or tenant labels) and formats valid Prometheus `text/plain; version=0.0.4` output with a single lock—meaning cardinality bombs cannot happen even if upstream callers pass arbitrary tenant IDs or long strings.

### 19. Why does `eval/run_eval.py` show `$0.53/1k` at `87%` cache hit rate while `"Always small"` costs `$0.52/1k`?
Because `Router + cache + slot guard` still sends uncached **hard** misses (~13% of requests, where `share_large` on misses is `62%`) to the `10×` more expensive `large` tier (`$5/M` in, `$15/M` out).
- `Router + cache + slot guard` matches **Always large accuracy (`95.1%` vs `95.3%`)** at **1/10th the cost (`$0.53` vs `$5.23/1k`)** and **`4 ms` simulated p50 (`6.92 ms` HTTP loopback p50 at `c=16`)**, whereas `"Always small"` only costs `$0.52/1k` because it gets **70.9% accuracy** (failing half of comparison queries). Cache doesn't beat `"Always small"` on unit price—it unlocks **`large`-tier quality at `small`-tier budget**.

### 20. What security and operational hardening would you prioritize next before multi-region production rollout?
1. Move rate limiting (`Redis ZSET`/Lua sliding window), spend reservations (`PostgreSQL SELECT ... FOR UPDATE` or Redis `DECRBYFLOAT` atomic budget), and quarantine state (`Redis SET` synced via pub/sub) out of process memory.
2. Offload CPU-heavy tokenization/regex/embedding steps to worker threads/pools (`anyio.to_thread.run_sync`) or multi-worker Uvicorn/Gunicorn (`--workers N`) behind a load balancer.
3. Require TLS termination + strict non-anonymous Grafana auth (`GF_AUTH_ANONYMOUS_ENABLED=false`) + optional `/metrics`/`/api/stats`/`/api/log` bearer protection outside private VPC networks.
4. Upgrade borderline escalation routing beyond regex heuristics using either small-model token entropy/self-consistency or a fine-tuned lightweight cross-encoder verifier evaluated strictly on held-out calibration sets.
