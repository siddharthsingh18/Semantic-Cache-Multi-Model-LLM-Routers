# Step 4 Scale, Multi-Worker HTTP, Embeddings & ANN Cache Results

Date: 2026-12-21  
Machine: Apple M5 (`10` CPU cores, `16.0 GB` RAM, `macOS-27.0-arm64`, Python `3.14.6`)

## 1. Embedding & ONNX INT8 Benchmark (`eval/eval_onnx_quant.py` -> `eval/onnx_quant_results.json`)

Held-out cache quality evaluated strictly on `eval/pairs/pairs.jsonl` (`test n=207`, `stage1+stage2` lexical guard, threshold `0.52` after `tune`/`val` check):

| Embedder Backend | Single Query (`mean / p95`) | Batch-64 (`ms/q`) | Cosine vs PyTorch | Held-Out `P / R / F1` (`n=207`) | Gate (`|dF1| <= 0.01`) |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `SentenceTransformerEmbedder` (`PyTorch CPU`) | `4.037 / 4.617 ms` | `0.514 ms/q` | `1.00000` | `1.0000 / 0.9381 / 0.9681` (`0` wrong) | reference |
| `ONNXEmbedder` (`onnx_fp32`, CPU) | `1.006 / 1.120 ms` | `0.438 ms/q` | `1.00000` | `1.0000 / 0.9381 / 0.9681` (`0` wrong) | reference (`4.01x` faster single) |
| `ONNXEmbedder` (`onnx_int8`, dynamic `QUInt8`) | **`0.666 / 0.875 ms`** | **`0.435 ms/q`** | `0.98571` | `1.0000 / 0.9278 / 0.9626` (`0` wrong) | **PASS** (`-0.0055`, `1.51x` vs FP32) |

## 2. Semantic Cache ANN Lookup Scaling (`1k` to `1M` · `eval/bench_cache.py` -> `eval/cache_ann_results.json`)

Clustered 384-d normalized semantic corpus (`top_k=5`, `n_queries=200`, HNSW `M=16, ef_construction=128`, rejecting any setting with `recall@5 < 0.99`):

| Entries | Exact (`InMemoryCacheStore` / f32 scan) mean / p50 / p95 | HNSW Accepted Setting (`recall@5 >= 0.99`) | HNSW mean / p50 / p95 | Recall@5 (Rejected Candidates) |
| :--- | :--- | :--- | :--- | :--- |
| `1,000` | `0.0215` / `0.0216` / `0.0261 ms` | `ef=8` | `0.0388` / `0.0384` / `0.0438 ms` | `1.0000` (`none`) |
| `10,000` | `0.1515` / `0.1472` / `0.2498 ms` | `ef=8` | `0.0578` / `0.0568` / `0.0688 ms` | `1.0000` (`none`) |
| `100,000` | `2.4297` / `2.4577` / `2.7073 ms` | `ef=128` | `0.4511` / `0.4435` / `0.5256 ms` | `1.0000` (`ef=8` rejected at `0.9100`) |
| `1,000,000` (`1M`) | `24.4729` / `24.8502` / `27.2449 ms` | **`ef=256`** | **`1.4915` / `1.3929` / `1.9970 ms`** | **`0.9970`** (`ef=8` `0.4820` and `ef=128` `0.9670` rejected) |

*Exact NumPy scan remains faster below ~`10,000` entries; at `1M` entries HNSW with `ef_search=256` delivers a `16.4x` mean speedup (`1.49 ms` vs `24.47 ms`) while preserving `99.70%` `recall@5`. `HNSWCacheStore` defaults to `ef_search=256`.*

## 3. Loopback HTTP Scaling with CPU & Batch Telemetry (`eval/bench_scale.py` -> `eval/scale_results.json`)

Instant mock provider, regex+entropy PII active (spaCy NER disabled to isolate embed/HTTP/worker scaling), `embed_batch_max=32`, `0` errors across all runs:

| Server / Embedder / Cache | Endpoint | `c=1` req/s (p50) | `c=8` req/s (p50 / p95 / CPU) | `c=64` req/s (p50 / p95 / CPU) |
| :--- | :--- | :--- | :--- | :--- |
| `uvicorn 1w` (`asyncio+h11`, PyTorch MPS, `memory`) | `/api/ask` | `150.9` (`4.91 ms`) | `453.6` (`15.60` / `26.98 ms`, `79.4%`) | `178.3` (`213.08` / `1038.97 ms`, `47.1%`) |
| `uvicorn 1w` (`uvloop+httptools`, PyTorch CPU, `memory`) | `/api/ask` | `164.1` (`5.99 ms`) | `403.2` (`19.08` / `26.37 ms`, `131.0%`) | `154.5` (`236.33` / `1252.10 ms`, `90.1%`) |
| `uvicorn 1w` (`uvloop+httptools`, ONNX FP32, `memory`) | `/api/ask` | `146.7` (`5.82 ms`) | `379.4` (`21.17` / `27.05 ms`, `422.1%`) | `123.9` (`339.59` / `1411.54 ms`, `266.5%`) |
| `gunicorn 4w` (`uvloop+httptools`, ONNX FP32, stateless) | `/api/ask` | `213.3` (`4.25 ms`) | **`896.2`** (`7.45` / `14.36 ms`, `369.7%`) | `246.2` (`174.56` / `723.76 ms`, `62.7%`) |
| `gunicorn 4w` (`uvloop+httptools`, ONNX INT8, stateless) | `/api/ask` | **`308.0`** (`3.01 ms`) | `434.6` (`18.03` / `23.02 ms`, `114.1%`) | `278.2` (`143.64` / `721.79 ms`, `71.3%`) |
| `gunicorn 4w` (`uvloop+httptools`, Hashing, stateless) | `/api/ask` | — | — | **`463.6`** (`91.45` / `372.85 ms`, `34.8%`) |
| `gunicorn 4w` (`uvloop+httptools`, ONNX FP32, stateless) | `/v1/chat/completions` | `337.0` (`2.61 ms`) | **`785.5`** (`10.88` / `14.21 ms`, `201.3%`) | `258.0` (`149.00` / `731.15 ms`, `63.3%`) |
| `gunicorn 4w` (`uvloop+httptools`, ONNX INT8, stateless) | `/v1/chat/completions` | **`383.2`** (`2.35 ms`) | `729.2` (`5.25` / `23.08 ms`, `227.9%`) | `267.1` (`151.39` / `752.60 ms`, `67.6%`) |

## 4. Infrastructure & Limitations

- **Multi-replica Compose Proxy (`docker-compose.yml`, `deploy/nginx/scale.conf`):** The `scale` profile runs `gateway-proxy` (`nginx:alpine` on `127.0.0.1:${GATEWAY_SCALE_PORT:-8001}`) load-balancing (`least_conn` + SSE `proxy_buffering off`) across `gateway-scale` replicas (`replicas: 2`, `GATEWAY_WORKERS=2`) backed by Redis Stack (`redis`) and PostgreSQL (`postgres:16-alpine`), guarded by `validate_multiworker_config`.
- **Direct ASGI vs Loopback Gap:** Direct ASGI pooling reached `790.7 req/s` (`c=64`) without HTTP framing/socket/JSON round-trips; single-process Python `httpx.AsyncClient` load generation queues above `c=8` on loopback, while multi-worker Gunicorn raises `c=8` HTTP throughput above `896 req/s`. On this host, Docker daemon was stopped during the session, so Compose syntax was verified offline via `docker compose --profile scale config` rather than live multi-container traffic.
