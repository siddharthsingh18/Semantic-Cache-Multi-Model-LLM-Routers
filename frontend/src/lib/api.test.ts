import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchHealth, fetchStats, GatewayApiError, isAuthError, replayTraffic } from "./api";
import { askGateway } from "./routeApi";
import { clearAuthCredentials, setAuthCredentials } from "./authStore";

function jsonResponse(body: unknown, status = 200, headers?: HeadersInit): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

describe("api client", () => {
  afterEach(() => {
    clearAuthCredentials();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("attaches in-memory credentials headers without touching localStorage", async () => {
    const setItemSpy = vi.spyOn(Storage.prototype, "setItem");
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ ok: true, n: 300 }));
    vi.stubGlobal("fetch", fetchMock);

    setAuthCredentials({ apiKey: "key-123", adminToken: "adm-456", tenantId: "acme" });
    const res = await replayTraffic({ n: 300 });
    expect(res).toEqual({ ok: true, n: 300 });

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const headers = init.headers as Headers;
    expect(headers.get("X-API-Key")).toBe("key-123");
    expect(headers.get("X-Admin-Token")).toBe("adm-456");
    expect(headers.get("X-Tenant-ID")).toBe("acme");
    expect(setItemSpy).not.toHaveBeenCalled();
  });

  it("normalizes 401/403 auth errors and 429 rate-limit errors", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(jsonResponse({ error: "Invalid admin credentials" }, 403)),
    );

    try {
      await replayTraffic({ n: 10 });
      expect.unreachable("Should throw");
    } catch (err) {
      expect(isAuthError(err)).toBe(true);
      expect(err).toBeInstanceOf(GatewayApiError);
      if (err instanceof GatewayApiError) {
        expect(err.status).toBe(403);
        expect(err.code).toBe("auth");
        expect(err.message).toBe("Invalid admin credentials");
      }
    }

    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          jsonResponse({ error: "Rate limit exceeded" }, 429, { "Retry-After": "12" }),
        ),
    );
    await expect(askGateway({ question: "hi" })).rejects.toMatchObject({
      code: "rate_limit",
      status: 429,
      retryAfterSec: 12,
    });
  });

  it("throws validation error on malformed schema payload", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse({ status: 42 })));
    await expect(fetchHealth()).rejects.toMatchObject({ code: "validation" });
  });

  it("rejects timed-out requests with GatewayApiError timeout", async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      "fetch",
      vi.fn((_url: string, init?: RequestInit) => {
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            reject(new DOMException("Aborted", "AbortError"));
          });
        });
      }),
    );

    const pending = fetchStats();
    const expectation = expect(pending).rejects.toMatchObject({ code: "timeout", status: 408 });
    await vi.advanceTimersByTimeAsync(15_001);
    await expectation;
  });
});
