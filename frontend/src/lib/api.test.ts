import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, askGateway, fetchLog, fetchStats, replayTraffic } from "./api";
import { clearAuthCredentials, setAuthCredentials } from "./authStore";

function jsonResponse(body: unknown, status = 200, headers?: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

describe("api client & Zod validation", () => {
  afterEach(() => {
    clearAuthCredentials();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("attaches in-memory X-API-Key and X-Admin-Token headers without touching localStorage", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(jsonResponse({ ok: true, n: 10 }));
    const storageSpy = vi.spyOn(Storage.prototype, "getItem");

    setAuthCredentials({ apiKey: "gw-key-123", adminToken: "admin-secret" });
    const res = await replayTraffic({ n: 10 });

    expect(res).toEqual({ ok: true, n: 10 });
    expect(storageSpy).not.toHaveBeenCalled();

    const [, init] = fetchSpy.mock.calls[0];
    expect(init?.headers).toEqual({
      "Content-Type": "application/json",
      "X-API-Key": "gw-key-123",
      "X-Admin-Token": "admin-secret",
    });
  });

  it("validates empty and populated /api/stats shapes", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(jsonResponse({ n: 0 }));
    const empty = await fetchStats();
    expect(empty).toEqual({ n: 0 });

    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      jsonResponse({
        n: 2,
        cost: 0.001,
        baseline: 0.01,
        baseline_cost_estimated: false,
        savings: 0.9,
        hit_rate: 0.5,
        p50: 4,
        p95: 250,
        accuracy: 1.0,
        split: { cache: 1, small: 1, large: 0 },
        wrong_cache_hits: 0,
        blocked: 0,
        cache_errors: 0,
        cum_cost: [0.001, 0.001],
        cum_base: [0.005, 0.01],
        latencies: [250, 4],
        guard: true,
      }),
    );
    const full = await fetchStats();
    expect(full.n).toBe(2);
  });

  it("throws a clear schema ApiError when response shape differs", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse([{ wrongField: "bad" }]));

    await expect(fetchLog()).rejects.toMatchObject({
      name: "ApiError",
      kind: "schema",
      status: 200,
    });
  });

  it("normalizes 401/403 and 429 Retry-After errors", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      jsonResponse({ error: "Admin credentials required" }, 401),
    );
    try {
      await replayTraffic({ n: 5 });
      expect.unreachable("Should have thrown 401");
    } catch (err) {
      expect(err).toBeInstanceOf(ApiError);
      const apiErr = err as ApiError;
      expect(apiErr.isAuthError).toBe(true);
      expect(apiErr.status).toBe(401);
      expect(apiErr.message).toBe("Admin credentials required");
    }

    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      jsonResponse({ error: "Rate limit exceeded" }, 429, { "Retry-After": "12" }),
    );
    await expect(askGateway({ question: "hi" })).rejects.toMatchObject({
      kind: "rate_limit",
      status: 429,
      retryAfterSec: 12,
    });
  });

  it("normalizes timeouts via AbortController", async () => {
    vi.useFakeTimers();
    vi.spyOn(globalThis, "fetch").mockImplementation(
      (_input, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            reject(new DOMException("Aborted", "AbortError"));
          });
        }),
    );

    const promise = fetchStats();
    const assertion = expect(promise).rejects.toMatchObject({
      kind: "timeout",
      status: null,
    });
    await vi.advanceTimersByTimeAsync(15_100);
    await assertion;
  });
});
