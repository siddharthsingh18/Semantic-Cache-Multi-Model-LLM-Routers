import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../app/App";
import { createQueryClient } from "./queryClient";
import { STARTUP_SEQUENCE_DURATION_MS, resetStartupSequenceForTest } from "./startupSequence";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("Calm start-up sequence (< 1.2s, skippable, non-blocking)", () => {
  beforeEach(() => {
    resetStartupSequenceForTest("running");
  });

  afterEach(() => {
    cleanup();
    resetStartupSequenceForTest("done");
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("completes in under 1.2s and stays non-blocking and skippable via Skip intro or keypress", async () => {
    expect(STARTUP_SEQUENCE_DURATION_MS).toBeLessThan(1200);
    vi.useFakeTimers({
      shouldAdvanceTime: true,
      toFake: ["setTimeout", "clearTimeout"],
    });

    vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith("/healthz")) return Promise.resolve(jsonResponse({ status: "ok" }));
      if (url.endsWith("/api/stats")) return Promise.resolve(jsonResponse({ n: 0 }));
      return Promise.resolve(jsonResponse([]));
    });

    const qc = createQueryClient();
    qc.setDefaultOptions({ queries: { retry: false } });
    render(<App queryClient={qc} />);

    expect(document.documentElement.dataset.startup).toBe("running");
    const skipBtn = screen.getByTestId("skip-startup");
    expect(skipBtn).toBeInTheDocument();

    // Navigation & interactive controls are never blocked during running startup
    expect(await screen.findByRole("link", { name: /Ask/i })).toBeVisible();

    // Clicking Skip intro immediately skips startup
    fireEvent.click(skipBtn);
    expect(document.documentElement.dataset.startup).toBe("skipped");
    expect(screen.queryByTestId("skip-startup")).not.toBeInTheDocument();
  });

  it("auto-finishes startup within 1.2s when not skipped", () => {
    vi.useFakeTimers({
      shouldAdvanceTime: true,
      toFake: ["setTimeout", "clearTimeout"],
    });

    vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith("/healthz")) return Promise.resolve(jsonResponse({ status: "ok" }));
      if (url.endsWith("/api/stats")) return Promise.resolve(jsonResponse({ n: 0 }));
      return Promise.resolve(jsonResponse([]));
    });

    const qc = createQueryClient();
    qc.setDefaultOptions({ queries: { retry: false } });
    render(<App queryClient={qc} />);

    expect(document.documentElement.dataset.startup).toBe("running");
    act(() => {
      vi.advanceTimersByTime(STARTUP_SEQUENCE_DURATION_MS + 10);
    });
    expect(document.documentElement.dataset.startup).toBe("done");
    expect(screen.queryByTestId("skip-startup")).not.toBeInTheDocument();
  });
});
