# Step 4 Scale, Multi-Worker HTTP, Embeddings & ANN Cache Results

Date: 2026-12-21  
Machine: Apple M5 (`10` CPU cores, `16.0 GB` RAM, `macOS-27.0-arm64`, Python `3.14.6`)

## 1. Embedding Micro-Benchmark (`all-MiniLM-L6-v2` 384-d vs Hashing 2048-d)

Cosine parity between `SentenceTransformerEmbedder(device="cpu")` and `ONNXEmbedder` on identical inputs: **`1.0000`**.

| Embedder Backend | 64 Single Queries (`ms/q`) | 64-Item Batch (`ms/q`) |
| :--- | :--- | :--- |
| `SentenceTransformerEmbedder` (`PyTorch default / MPS`) | `219.8 ms` (`3.43 ms/q`) | `23.3 ms` (`0.36 ms/q`) |
| `SentenceTransformerEmbedder` (`PyTorch CPU`) | `284.4 ms` (`4.44 ms/q`) | `34.6 ms` (`0.54 ms/q`) |
| `ONNXEmbedder` (`onnxruntime CPU`, HuggingFace `onnx/model.onnx`) | `111.6 ms` (`1.74 ms/q`) | `46.3 ms` (`0.72 ms/q`) |
| `HashingEmbedder` (`2048`-d) | `6.3 ms` (`0.10 ms/q`) | `2.6 ms` (`0.04 ms/q`) |

## 2. Semantic Cache ANN Lookup Scaling (`eval/bench_cache.py` -> `eval/cache_ann_results.json`)

Clustered 384-d normalized semantic corpus (`top_k=5`, `n_queries=200`, HNSW `M=16, ef_construction=128, ef_search=128`):

| Entries | Exact (`InMemoryCacheStore`) mean / p50 / p95 | HNSW (`HNSWCacheStore`, `hnswlib`) mean / p50 / p95 | Recall@5 |
| :--- | :--- | :--- | :--- |
| `1,000` | `0.0174` / `0.0172` / `0.0215 ms` | `0.1291` / `0.1282` / `0.1385 ms` | `1.0000` |
| `10,000` | `0.1355` / `0.1369` / `0.1693 ms` | `0.2622` / `0.2593` / `0.2875 ms` | `1.0000` |
| `100,000` | `2.4723` / `2.4824` / `2.7362 ms` | `0.4422` / `0.4341` / `0.5116 ms` | `1.0000` |

*Exact NumPy matmul remains faster below ~`15,000` entries; HNSW delivers a `5.6x` latency speedup at `100,000` entries (`0.442 ms` vs `2.472 ms`) with `1.0000` `recall@5` on clustered corpora.*

## 3. Loopback HTTP Scaling (`eval/bench_scale.py` -> `eval/scale_results.json`)

Instant mock provider, regex+entropy PII enabled (spaCy NER disabled in isolated HTTP test).

| Server / Embedder / Cache | Endpoint | `c=1` req/s (p50) | `c=8` req/s (p50 / p95) | `c=64` req/s (p50 / p95) |
| :--- | :--- | :--- | :--- | :--- |
| `uvicorn 1w` (`asyncio+h11`, PyTorch MPS, `memory`) | `/api/ask` | `179.0` (`4.96 ms`) | `473.6` (`15.21` / `25.69 ms`) | `184.8` (`211.45` / `1026.37 ms`) |
| `uvicorn 1w` (`uvloop+httptools`, PyTorch CPU, `memory`) | `/api/ask` | `146.3` (`6.40 ms`) | `385.5` (`18.86` / `30.06 ms`) | `184.7` (`238.84` / `894.22 ms`) |
| `uvicorn 1w` (`uvloop+httptools`, ONNX CPU, `memory`) | `/api/ask` | `365.9` (`2.60 ms`) | `661.8` (`11.62` / `20.12 ms`) | `169.8` (`257.08` / `960.36 ms`) |
| `uvicorn 1w` (`uvloop+httptools`, ONNX CPU, `hnsw`) | `/api/ask` | — | — | `170.2` (`244.20` / `1086.62 ms`) |
| `gunicorn 4w` (`uvloop+httptools`, ONNX CPU, stateless) | `/api/ask` | `311.4` (`2.97 ms`) | **`1087.6`** (`7.14` / `12.78 ms`) | `294.7` (`135.46` / `628.60 ms`) |
| `gunicorn 4w` (`uvloop+httptools`, Hashing, stateless) | `/api/ask` | — | — | **`458.3`** (`103.02` / `360.88 ms`) |
| `uvicorn 1w` (`asyncio+h11`, PyTorch MPS, `memory`) | `/v1/chat/completions` | `197.0` (`4.71 ms`) | `521.1` (`14.96` / `18.38 ms`) | `184.9` (`200.86` / `942.21 ms`) |
| `gunicorn 4w` (`uvloop+httptools`, ONNX CPU, stateless) | `/v1/chat/completions` | `392.6` (`2.41 ms`) | `688.0` (`11.54` / `14.16 ms`) | `281.4` (`121.13` / `722.76 ms`) |

## 4. Infrastructure & Limitations

- **Multi-worker Safety Guard (`validate_multiworker_config` in `server.py`):** Refuses startup if `GATEWAY_WORKERS > 1` with process-local `memory` or `hnsw` cache backends, local `sqlite` logs, or `sqlite` auth without `REDIS_URL`.
- **Docker Compose `scale` profile:** `docker-compose.yml` defines a `scale` profile pairing `gateway-scale` (`4` Gunicorn `GatewayUvicornWorker` processes) with `redis` (`redis-stack-server` HNSW + atomic Lua rate limits/spend reservations) and `postgres` (`postgres:16-alpine`).
- **Remaining Limitations:** On this host, Docker daemon was stopped during the session, so live Redis Stack + Postgres multi-container throughput was verified via mock/unit tests and static Compose/Gunicorn checks rather than live multi-container execution. At `c=64` in `eval/bench_scale.py`, the single-process Python `httpx.AsyncClient` generator introduces HTTP/1.1 client-side queueing above `c=8`.
