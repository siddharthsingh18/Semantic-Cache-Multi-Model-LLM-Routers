import { QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "../../lib/queryClient";
import type { GatewayRecord } from "../../lib/types";
import { AskPage } from "./AskPage";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function renderAsk() {
  const qc = createQueryClient();
  qc.setDefaultOptions({ queries: { retry: false } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter
        future={{
          v7_startTransition: true,
          v7_relativeSplatPath: true,
        }}
      >
        <AskPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const GUARD_BLOCKED_RECORD: GatewayRecord = {
  question: "What is the price of the Team plan?",
  qid: "q2",
  difficulty: "easy",
  ts: 1700000000,
  response_id: "resp-guard-1",
  cache_entry_id: "entry-team-1",
  tenant_id: "default",
  model: "small",
  provider_model: "llama3.2:3b",
  finish_reason: "stop",
  answer: "The Team plan costs $35 per user per month.",
  correct: true,
  cost_usd: 0.00042,
  baseline_cost_usd: 0.0042,
  baseline_cost_estimated: true,
  tokens_estimated: true,
  latency_ms: 265,
  input_tokens: 660,
  output_tokens: 22,
  cache_hit: false,
  wrong_cache_hit: false,
  attempts: [],
  cache_similarity: 0.912,
  cache_reason: "blocked by slot guard",
  p_hard: 0.145,
};

describe("AskPage", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("loads example chips and renders blocked-by-guard step trace, estimate label, and feedback", async () => {
    const user = userEvent.setup();
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith("/api/examples")) {
        return Promise.resolve(
          jsonResponse([
            "What is the price of the Pro plan?",
            "What is the price of the Team plan?",
          ]),
        );
      }
      if (url.endsWith("/api/ask")) {
        return Promise.resolve(jsonResponse(GUARD_BLOCKED_RECORD));
      }
      if (url.endsWith("/api/feedback")) {
        return Promise.resolve(
          jsonResponse({
            ok: true,
            quarantined: true,
            response_id: "resp-guard-1",
            cache_entry_id: "entry-team-1",
          }),
        );
      }
      return Promise.resolve(jsonResponse({}));
    });

    renderAsk();

    const teamChip = await screen.findByRole("button", {
      name: "What is the price of the Team plan?",
    });
    await user.click(teamChip);

    expect(await screen.findByText("1 · Cache")).toBeInTheDocument();
    expect(screen.getByText("2 · Slot guard")).toBeInTheDocument();
    expect(screen.getByText("blocked near-miss")).toBeInTheDocument();
    expect(screen.getByText("3 · Router")).toBeInTheDocument();
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "14");
    expect(screen.getByText("4 · Model")).toBeInTheDocument();
    expect(screen.getByText("5 · Answer")).toBeInTheDocument();
    expect(screen.getByText("The Team plan costs $35 per user per month.")).toBeInTheDocument();
    expect(screen.getByText("Always-large (estimate)")).toBeInTheDocument();
    expect(screen.getByText("265 ms")).toBeInTheDocument();

    const answerCard = screen
      .getByText("The Team plan costs $35 per user per month.")
      .closest("[data-tint]");
    expect(answerCard).toHaveAttribute("data-tint", "violet");

    await user.click(screen.getByRole("button", { name: "Thumbs down" }));
    expect(await screen.findByText("Feedback saved · cache entry quarantined")).toBeInTheDocument();

    expect(fetchSpy).toHaveBeenCalledWith(
      "/api/feedback",
      expect.objectContaining({
        method: "POST",
      }),
    );
  });

  it("displays the server error message when /api/ask fails", async () => {
    const user = userEvent.setup();
    vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith("/api/examples")) return Promise.resolve(jsonResponse([]));
      if (url.endsWith("/api/ask")) {
        return Promise.resolve(jsonResponse({ error: "Upstream provider failed" }, 502));
      }
      return Promise.resolve(jsonResponse({}));
    });

    renderAsk();

    const textarea = screen.getByLabelText("Prompt");
    await user.type(textarea, "Recommend a plan");
    await user.click(screen.getByRole("button", { name: /Begin/i }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Upstream provider failed");
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });

  it("shows breathing loader and supports cancelling an in-flight request", async () => {
    const user = userEvent.setup();
    vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith("/api/examples")) return Promise.resolve(jsonResponse([]));
      if (url.endsWith("/api/ask")) {
        return new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            reject(new DOMException("Aborted", "AbortError"));
          });
        });
      }
      return Promise.resolve(jsonResponse({}));
    });

    renderAsk();

    await user.type(screen.getByLabelText("Prompt"), "Slow prompt");
    await user.click(screen.getByRole("button", { name: /Begin/i }));

    expect(await screen.findByText("Routing your prompt…")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Cancel request" }));

    await waitFor(() => {
      expect(screen.getByText("Request cancelled.")).toBeInTheDocument();
    });
  });

  it("disables feedback with tooltip when response_id is absent and uses teal tint on cache hit", async () => {
    const user = userEvent.setup();
    const hitWithoutId: GatewayRecord = {
      ...GUARD_BLOCKED_RECORD,
      response_id: "",
      cache_entry_id: null,
      model: "cache",
      cache_hit: true,
      cache_reason: "hit",
      cached_from: "Pro plan cost?",
      p_hard: undefined,
      correct: null,
    };

    vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith("/api/examples")) return Promise.resolve(jsonResponse([]));
      if (url.endsWith("/api/ask")) return Promise.resolve(jsonResponse(hitWithoutId));
      return Promise.resolve(jsonResponse({}));
    });

    renderAsk();

    await user.type(screen.getByLabelText("Prompt"), "Pro price?");
    await user.click(screen.getByRole("button", { name: /Begin/i }));

    expect(await screen.findByText(/Reused cached answer to:/i)).toBeInTheDocument();
    expect(screen.queryByText(/· Router/)).not.toBeInTheDocument();

    const answerCard = screen
      .getByText("The Team plan costs $35 per user per month.")
      .closest("[data-tint]");
    expect(answerCard).toHaveAttribute("data-tint", "teal");

    const disabledTrigger = screen.getByRole("button", { name: "Feedback unavailable" });
    act(() => {
      disabledTrigger.focus();
    });
    expect(screen.getByRole("tooltip")).toHaveTextContent(
      "Feedback is disabled because no response_id was returned.",
    );
  });
});
