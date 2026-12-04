# ⚡ LLM Gateway: semantic caching + cost-aware model routing

A gateway that sits in front of your LLMs and decides, for every request, **whether to call a model at all, and which one**:

1. **Semantic cache.** If a similar question was answered before, reuse that answer: $0 and about 4 ms.
2. **Slot guard.** Never reuse an answer when a *key detail* differs, such as the plan name, a number, or the intent (cancel vs pause).
3. **Cost-aware router.** A classifier trained from scratch predicts whether a question is easy or hard. Easy questions go to a cheap small model, hard ones to the large model.
4. **Dashboard.** Live cost vs an "always use the large model" baseline, cache hit rate, p50/p95 latency, where requests went, and a request log showing each decision.

Everything is from scratch in Python (NumPy) with a plain-JS dashboard. No frameworks.

![Dashboard](screenshots/dashboard_guard.png)

## Results

**Setup:** 3,000 requests per run, **averaged over 10 different traffic samples** (range in brackets). Traffic is 75 distinct customer-support questions about a fictional SaaS product. Popularity is skewed: a few questions are asked a lot, and easy look-ups are 3× as common as hard questions. Requests carry realistic noise such as greetings, lowercase and missing punctuation, which gives 2,300+ unique phrasings per run.

| Setup | Cost / 1k requests | Answers correct | p50 latency |
|---|---|---|---|
| Always large model (baseline) | $5.23 | 95.3% (93.1–97.4) | 3,424 ms |
| Always small model | $0.52 | 🔴 70.9% (59.3–85.2) | 1,091 ms |
| **Router** | **$3.28 (−37%)** | **94.7%** (91.0–96.4) | 2,597 ms |
| Router + cache, **no guard** | $0.18 | 🔴 **53.8%** (45.7–61.3) | 4 ms |
| **Router + cache + slot guard** | **$0.63 (−88%)** | **94.8%** (93.2–96.1) | **4 ms** |
| Perfect router (upper bound) | $3.01 | 95.0% | 2,140 ms |

- **The router:** 37% cheaper than always using the large model, for 0.6 points of accuracy. A *perfect* router would only save 43%, so this one captures most of what routing can give on this traffic.
- **Cache + guard:** 88% cheaper, with the same accuracy as the router alone, and the median response is ~4 ms instead of ~3.4 s.
- **Cache without the guard** looks like the cheapest option, but it gets almost half its answers wrong. That's why the guard exists.

![Config comparison](screenshots/config_comparison.png)
![Cost vs quality](screenshots/cost_vs_quality.png)

*The cost vs quality chart: the grey line is the router at different confidence thresholds, so you can choose your own trade-off. The green dot (router + cache + guard) sits far to the left of everything else.*

## The three findings that matter

### 1. A naive semantic cache gives confidently wrong answers

"How many API calls per day on **Pro**?" and "…on **Team**?" have **0.95 cosine similarity**, which passes any typical threshold. Without protection the cache returns Pro's limit to a Team customer. Real examples from the evaluation:

| Asked | Got the cached answer for | Similarity |
|---|---|---|
| …monthly price of **Free**? | …monthly price of **Pro**? | 0.96 |
| …cheapest plan for **15** seats, **150 GB and SSO**? | …**15** seats, **40 GB**? | 0.88 |
| …explain how to **cancel** my subscription | …explain how to get a **refund** | 0.85 |

**The fix is the slot guard.** Before reusing an answer, it checks that plan names, numbers and intent words (cancel / pause / refund / price…) match *exactly*:

![Cache threshold](screenshots/cache_threshold.png)

| Strategy | Hit rate | Wrong answers from cache (of 3,000) |
|---|---|---|
| Similarity ≥ 0.80 only | 95% | 🔴 1,167 |
| Similarity ≥ 0.99 only (very strict) | 76% | 0 |
| **Similarity ≥ 0.80 + slot guard** | **84%** | **0** |

The honest comparison is against a *very strict* threshold, which is also safe. The guard's real benefit is **+8 points of hit rate at the same safety**, because it can accept looser paraphrases and still block near-misses.

### 2. My first router learned a shortcut: "long question = hard"

The router is tested on **phrasings it never saw in training**. These are deliberately tricky: terse hard questions ("Pro vs Team storage?") and long, chatty easy ones ("Hi! Our marketing team has been on the Pro plan for a while and we were wondering, how much storage does it come with?").

| Router version | Accuracy on unseen phrasings | Easy → large (wastes money) | Hard → small (wrong answers) |
|---|---|---|---|
| v1: word n-grams + length/cue-word features | 🔴 55% | 20 | 14 |
| **v2: word n-grams, length features removed** | **87%** | 10 | **0** |
| v3: v2 + padding augmentation | 87% | 10 | 0 |

![Router training](screenshots/router_training.png)

- **v1 was a coin flip** on new wording. It had learned "long question = hard".
- **Removing the length features fixed most of it.** All of v2's remaining mistakes are in the *safe* direction: some chatty easy questions go to the large model, which costs a bit more but never lowers answer quality.
- Data augmentation (padding training questions with filler) **didn't help further**, so the simpler v2 ships.

### 3. A cache spreads mistakes as well as savings

If a model answers a popular question wrongly, the cache serves that wrong answer to everyone who asks it afterwards. The dashboard shows this: the request log marks wrong answers served from cache (✗). A production version needs a way to *invalidate* bad entries, such as user thumbs-down, a TTL, or only caching answers above a confidence level. I list this under limitations rather than claiming it's solved.

## How the cache warms up

![Cache warm-up](screenshots/cache_warmup.png)

The cache only pays off once it has seen enough traffic: about 31% hit rate after 100 requests, 71% after 1,000, and 84% after 3,000. **The final hit rate depends on how repetitive your traffic is.** A support bot answering 75 types of question will hit far more often than an open-ended assistant. The router's 37% saving doesn't depend on repetition at all.

## The dashboard

| Slot guard ON: near-miss blocked, routed instead | Slot guard OFF: wrong answer served from cache |
|---|---|
| ![](screenshots/dashboard_guard.png) | ![](screenshots/dashboard_no_guard.png) |

Each request shows its full decision path:
1. **Cache lookup**, with the best similarity score
2. **Slot guard**, which can block the reuse
3. **Router**, with P(hard) and the threshold
4. **Model**

It also shows the cost against what the large model would have charged, and the latency. Toggle the guard and press **Replay 300 requests** to watch the KPIs, the spend curve and the latency histogram fill up.

![Router decision](screenshots/dashboard_router.png)

## Run it

```bash
pip install -r requirements.txt
python server.py                   # dashboard at http://localhost:8000
python -m unittest discover tests -v
python train_router.py             # retrain the router (compares v1/v2/v3)
python eval/run_eval.py            # full evaluation + all charts (~2 min)
python data/build_dataset.py       # regenerate the question set
```

## Project structure

```
llm-gateway/
├── gateway/
│   ├── gateway.py     # cache -> guard -> router -> model, with cost/latency accounting
│   ├── cache.py       # semantic cache + slot guard
│   ├── router.py      # logistic-regression router (from scratch) + augmentation
│   ├── providers.py   # simulated LLMs (swap for real API clients)
│   └── text.py        # TF-IDF embedder, token estimate
├── config.json        # model prices, latency, cache/router thresholds
├── data/build_dataset.py
├── train_router.py
├── eval/run_eval.py   # traffic replay, 10-sample robustness, sweeps, charts
├── server.py          # dashboard API (Python standard library only)
├── web/               # dashboard UI (plain JS + canvas charts)
└── tests/             # 12 tests
```

## Honest limitations

- **The LLMs are simulated.** This was built without API access. Each "model" has an explicit profile in `config.json`: price, latency, and how often it answers easy and hard questions correctly (small: 95% / 35%, large: 98% / 92%).
  - So the accuracy numbers measure the **gateway's decisions** under those assumptions, not any real model.
  - The prices are **illustrative**, set at a 10× ratio between the two models.
  - To go live, replace `SimulatedModel.complete()` with a real API call. Nothing else changes.
- **The embedder is TF-IDF, not a neural embedding model.** It runs offline but misses paraphrases that share no words ("cost" vs "price"). A neural embedder would catch more paraphrases, but would also score near-misses as *more* similar, which makes the slot guard more important, not less.
- **The slot guard is hand-written for this domain** (plan names, numbers, intents). A different product needs its own slot list, or an entity extractor.
  - **Known false block:** in "hey **team**, …" the word "team" looks like the *Team* plan, so the cache hit is refused. That's a safe failure (one extra model call) and it has its own test.
- **The traffic is synthetic.** It has 75 question types with a skewed popularity curve. Real traffic will have a different repeat rate, and the cache savings scale with it.
- **Cached wrong answers are never invalidated** (see finding 3).

## License
MIT
