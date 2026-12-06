import { QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "../../lib/queryClient";
import type { GatewayRecord } from "../../lib/types";
import { LogPage } from "./LogPage";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeRecord(overrides: Partial<GatewayRecord> & { response_id: string }): GatewayRecord {
  return {
    question: "Default question",
    qid: null,
    difficulty: "easy",
    ts: 1700000000,
    cache_entry_id: null,
    tenant_id: "default",
    model: "small",
    provider_model: "llama3.2:3b",
    finish_reason: "stop",
    answer: "Sample answer",
    correct: true,
    cost_usd: 0.0004,
    baseline_cost_usd: 0.004,
    baseline_cost_estimated: false,
    tokens_estimated: false,
    latency_ms: 210,
    input_tokens: 660,
    output_tokens: 20,
    cache_hit: false,
    wrong_cache_hit: false,
    attempts: [],
    p_hard: 0.12,
    cache_similarity: 0.55,
    cache_reason: "below threshold",
    ...overrides,
  };
}

const SAMPLE_ROWS: GatewayRecord[] = [
  makeRecord({
    response_id: "r-cache",
    question: "What is the price of the Pro plan?",
    model: "cache",
    cache_hit: true,
    cache_similarity: 0.96,
    cache_reason: "hit",
    cached_from: "Pro plan pricing?",
    p_hard: undefined,
    cost_usd: 0,
    latency_ms: 4,
  }),
  makeRecord({
    response_id: "r-guard",
    question: "What is the price of the Team plan?",
    model: "small",
    cache_hit: false,
    cache_similarity: 0.91,
    cache_reason: "blocked by slot guard",
    p_hard: 0.15,
    latency_ms: 230,
  }),
  makeRecord({
    response_id: "r-large",
    question: "Recommend a plan for 15 users needing 150 GB and SSO.",
    model: "large",
    provider_model: "gpt-4o-mini",
    p_hard: 0.88,
    cost_usd: 0.0052,
    latency_ms: 1450,
  }),
  makeRecord({
    response_id: "r-error",
    question: "Broken upstream call",
    model: "large",
    finish_reason: "error",
    answer: null,
    correct: null,
    error: "Upstream timeout",
    p_hard: 0.72,
    latency_ms: 10000,
  }),
];

function renderLog() {
  const qc = createQueryClient();
  qc.setDefaultOptions({ queries: { retry: false } });
  return {
    qc,
    ...render(
      <QueryClientProvider client={qc}>
        <MemoryRouter
          future={{
            v7_startTransition: true,
            v7_relativeSplatPath: true,
          }}
        >
          <LogPage />
        </MemoryRouter>
      </QueryClientProvider>,
    ),
  };
}

describe("LogPage", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("filters rows by chip and search query", async () => {
    const user = userEvent.setup();
    vi.spyOn(globalThis, "fetch").mockImplementation(() =>
      Promise.resolve(jsonResponse(SAMPLE_ROWS)),
    );

    renderLog();

    expect(await screen.findByText("What is the price of the Pro plan?")).toBeInTheDocument();
    expect(screen.getByRole("table")).toBeInTheDocument();

    // Filter: Cache hits
    await user.click(screen.getByRole("button", { name: "Cache hits" }));
    expect(screen.getByText("What is the price of the Pro plan?")).toBeInTheDocument();
    expect(screen.queryByText("What is the price of the Team plan?")).not.toBeInTheDocument();

    // Filter: Blocked by guard
    await user.click(screen.getByRole("button", { name: "Blocked by guard" }));
    expect(screen.getByText("What is the price of the Team plan?")).toBeInTheDocument();
    expect(screen.queryByText("What is the price of the Pro plan?")).not.toBeInTheDocument();

    // Filter: Errors
    await user.click(screen.getByRole("button", { name: "Errors" }));
    expect(screen.getByText("Broken upstream call")).toBeInTheDocument();
    expect(screen.queryByText("What is the price of the Team plan?")).not.toBeInTheDocument();

    // Back to All + Search query
    await user.click(screen.getByRole("button", { name: "All" }));
    const search = screen.getByRole("searchbox", { name: "Search requests" });
    await user.type(search, "SSO");
    expect(
      screen.getByText("Recommend a plan for 15 users needing 150 GB and SSO."),
    ).toBeInTheDocument();
    expect(screen.queryByText("What is the price of the Pro plan?")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(screen.getByText("Showing 4 of 4")).toBeInTheDocument();
  });

  it("opens detail drawer with DecisionTrace, collapsible raw JSON, feedback, and returns focus on Esc", async () => {
    const user = userEvent.setup();
    vi.spyOn(globalThis, "fetch").mockImplementation(() =>
      Promise.resolve(jsonResponse(SAMPLE_ROWS)),
    );

    renderLog();

    const rowBtn = await screen.findByRole("button", {
      name: "What is the price of the Team plan?",
    });
    await user.click(rowBtn);

    const dialog = await screen.findByRole("dialog", { name: "Request detail" });
    const closeBtn = within(dialog).getByRole("button", { name: "Close detail drawer" });
    expect(closeBtn).toHaveFocus();

    // Contains DecisionTrace + Raw JSON collapsible details + feedback
    expect(within(dialog).getByText("2 · Slot guard")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Thumbs up" })).toBeInTheDocument();

    const summary = within(dialog).getByText("Raw JSON payload");
    await user.click(summary);
    expect(within(dialog).getByText(/"response_id": "r-guard"/)).toBeInTheDocument();

    // Escape closes drawer and returns focus to the triggering row button
    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(rowBtn).toHaveFocus();
  });

  it("renders GlassCard rows on mobile (< 900px) and returns focus on Esc", async () => {
    const user = userEvent.setup();
    vi.stubGlobal("matchMedia", () => ({
      matches: false,
      media: "(min-width: 900px)",
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    vi.spyOn(globalThis, "fetch").mockImplementation(() =>
      Promise.resolve(jsonResponse(SAMPLE_ROWS)),
    );

    renderLog();

    const cardBtn = await screen.findByRole("button", {
      name: /What is the price of the Pro plan\?/i,
    });
    expect(screen.queryByRole("table")).not.toBeInTheDocument();

    await user.click(cardBtn);
    expect(await screen.findByRole("dialog")).toBeInTheDocument();

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(cardBtn).toHaveFocus();
  });

  it("virtualizes the list when rows exceed 200", async () => {
    const manyRows = Array.from({ length: 250 }, (_, i) =>
      makeRecord({
        response_id: `row-${String(i)}`,
        question: `Question number ${String(i)}`,
      }),
    );

    vi.spyOn(globalThis, "fetch").mockImplementation(() => Promise.resolve(jsonResponse(manyRows)));

    renderLog();

    expect(await screen.findByText("Showing 250 of 250")).toBeInTheDocument();
    const scrollWrap = screen.getByText("Question number 0").closest("[data-virtualized]");
    expect(scrollWrap).toHaveAttribute("data-virtualized", "true");

    const mountedTriggers = within(screen.getByRole("table"))
      .getAllByRole("button")
      .filter((b) => b.textContent.startsWith("Question number"));
    expect(mountedTriggers.length).toBeLessThan(60);
  });

  it("buffers new rows while user has a drawer open and slides them in without reordering existing rows", async () => {
    const user = userEvent.setup();
    let payload = SAMPLE_ROWS.slice(0, 2);
    vi.spyOn(globalThis, "fetch").mockImplementation(() => Promise.resolve(jsonResponse(payload)));

    const { qc } = renderLog();
    const firstRow = await screen.findByRole("button", {
      name: "What is the price of the Pro plan?",
    });

    // User opens drawer -> simulates reading
    await user.click(firstRow);
    expect(await screen.findByRole("dialog")).toBeInTheDocument();

    // New row arrives on refetch
    payload = [
      makeRecord({ response_id: "r-new", question: "Brand new question" }),
      ...SAMPLE_ROWS.slice(0, 2),
    ];
    await act(async () => {
      await qc.invalidateQueries({ queryKey: ["log"] });
    });

    expect(await screen.findByText(/1 new request arrived while reading/i)).toBeInTheDocument();
    expect(screen.queryByText("Brand new question")).not.toBeInTheDocument();

    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("button", { name: "Show new rows" }));
    expect(screen.getByText("Brand new question")).toBeInTheDocument();
  });
});
