import { QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "../../lib/queryClient";
import type { GatewayRecord } from "../../lib/types";
import { LogPage } from "./LogPage";

function makeRecord(overrides: Partial<GatewayRecord> = {}): GatewayRecord {
  const id = overrides.response_id ?? "resp-1";
  return {
    question: "Explain semantic caching in two sentences.",
    qid: "q-1",
    difficulty: "easy",
    ts: 1_760_000_000,
    response_id: id,
    cache_entry_id: "entry-1",
    tenant_id: "default",
    model: "small",
    provider_model: "mock-small",
    finish_reason: "stop",
    p_hard: 0.18,
    answer: "Semantic caching reuses answers for equivalent prompts.",
    correct: true,
    cost_usd: 0.0004,
    baseline_cost_usd: 0.015,
    baseline_cost_estimated: true,
    tokens_estimated: false,
    latency_ms: 42,
    input_tokens: 18,
    output_tokens: 24,
    cache_hit: false,
    cached_from: undefined,
    wrong_cache_hit: null,
    attempts: [{ tier: "small", ok: true }],
    cache_similarity: 0.72,
    cache_reason: "below threshold",
    error: undefined,
    ...overrides,
  };
}

function mockViewport({ desktop = true, reduced = true } = {}) {
  window.matchMedia = vi.fn().mockImplementation((query: string) => {
    let matches = false;
    if (query.includes("min-width: 900px")) matches = desktop;
    if (query.includes("prefers-reduced-motion")) matches = reduced;
    return {
      matches,
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    };
  });
}

function renderLogPage(qc = createQueryClient()) {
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
  });

  it("shows empty state when no log rows exist", async () => {
    mockViewport({ desktop: false });
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify([]), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      ),
    );

    renderLogPage();
    expect(await screen.findByText("No requests logged yet")).toBeInTheDocument();
  });

  it("renders mobile glass card rows below 900px and opens drawer on click", async () => {
    mockViewport({ desktop: false });
    const user = userEvent.setup();
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          new Response(
            JSON.stringify([
              makeRecord({ response_id: "m-1", question: "Mobile glass card prompt" }),
            ]),
            { status: 200, headers: { "Content-Type": "application/json" } },
          ),
        ),
    );

    renderLogPage();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    const trigger = await screen.findByTestId("log-trigger-m-1");
    await user.click(trigger);
    expect(await screen.findByTestId("log-drawer")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Close detail drawer" }));
    await waitFor(() => {
      expect(screen.queryByTestId("log-drawer")).not.toBeInTheDocument();
    });
  });

  it("filters rows, searches, opens drawer with raw JSON + feedback, and restores focus on Esc", async () => {
    mockViewport({ desktop: true });
    const user = userEvent.setup();
    const rows: GatewayRecord[] = [
      makeRecord({
        response_id: "r-hit",
        question: "Capital of France?",
        model: "cache",
        cache_hit: true,
        cache_similarity: 0.96,
        cache_reason: "semantic hit",
        p_hard: 0.05,
        latency_ms: 3,
      }),
      makeRecord({
        response_id: "r-blocked",
        question: "Compare Q3 revenue vs Q4 revenue",
        model: "large",
        cache_hit: false,
        cache_reason: "blocked by slot guard",
        p_hard: 0.89,
        latency_ms: 410,
      }),
      makeRecord({
        response_id: "r-err",
        question: "Broken upstream call",
        model: "small",
        finish_reason: "error",
        error: "502 Bad Gateway",
        correct: false,
      }),
    ];

    let feedbackPayload: unknown = null;
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string, init?: RequestInit) => {
        if (url === "/api/feedback") {
          feedbackPayload = typeof init?.body === "string" ? JSON.parse(init.body) : null;
          return Promise.resolve(
            new Response(
              JSON.stringify({
                ok: true,
                quarantined: true,
                response_id: "r-hit",
                cache_entry_id: "entry-1",
              }),
              { status: 200, headers: { "Content-Type": "application/json" } },
            ),
          );
        }
        return Promise.resolve(
          new Response(JSON.stringify(rows), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }),
        );
      }),
    );

    renderLogPage();

    expect(await screen.findByRole("table", { name: "Gateway request log" })).toBeInTheDocument();
    expect(screen.getByTestId("log-row-r-hit")).toBeInTheDocument();
    expect(screen.getByTestId("log-row-r-blocked")).toBeInTheDocument();
    expect(screen.getByTestId("log-row-r-err")).toBeInTheDocument();

    // Filter chip: Blocked
    await user.click(screen.getByRole("button", { name: /Blocked \(1\)/i }));
    expect(screen.getByTestId("log-row-r-blocked")).toBeInTheDocument();
    expect(screen.queryByTestId("log-row-r-hit")).not.toBeInTheDocument();

    // Back to All and search
    await user.click(screen.getByRole("button", { name: /All \(3\)/i }));
    const searchInput = screen.getByRole("searchbox", { name: "Search request log" });
    await user.type(searchInput, "France");
    expect(screen.getByTestId("log-row-r-hit")).toBeInTheDocument();
    expect(screen.queryByTestId("log-row-r-blocked")).not.toBeInTheDocument();
    await user.clear(searchInput);

    // Open drawer from row trigger and toggle Raw JSON + feedback
    const triggerBtn = screen.getByTestId("log-trigger-r-hit");
    await user.click(triggerBtn);

    const drawer = await screen.findByTestId("log-drawer");
    expect(drawer).toBeInTheDocument();

    const rawToggle = screen.getByRole("button", { name: /Raw JSON payload/i });
    await user.click(rawToggle);
    expect(screen.getByTestId("drawer-raw-json")).toHaveTextContent('"response_id": "r-hit"');

    await user.click(screen.getByRole("button", { name: "Thumbs down" }));
    await waitFor(() => {
      expect(feedbackPayload).toEqual({
        response_id: "r-hit",
        thumbs_down: true,
        rating: "down",
        cache_entry_id: "entry-1",
      });
    });
    expect(await screen.findByText("Cache entry quarantined.")).toBeInTheDocument();

    // Pressing Escape closes drawer and returns focus to the originating row button
    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(screen.queryByTestId("log-drawer")).not.toBeInTheDocument();
    });
    expect(document.activeElement).toBe(triggerBtn);
  });

  it("virtualises rows past 200 items and prepends newly arrived rows without reordering existing rows", async () => {
    mockViewport({ desktop: true, reduced: false });
    const manyRows = Array.from({ length: 240 }, (_, i) =>
      makeRecord({
        response_id: `row-${String(i)}`,
        question: `Sample prompt #${String(i)}`,
      }),
    );

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify(manyRows), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      ),
    );

    const { qc } = renderLogPage();

    const container = await screen.findByTestId("log-list-container");
    expect(container).toHaveAttribute("data-virtualized", "true");
    expect(container).toHaveAttribute("data-total-count", "240");
    const renderedRows = screen.getAllByTestId(/^log-row-row-/);
    expect(renderedRows.length).toBeLessThan(60);

    // Filter down to 2 initial rows, then inject a reversed poll + 1 new row
    const twoRows = [
      makeRecord({ response_id: "existing-a", question: "First shown row" }),
      makeRecord({ response_id: "existing-b", question: "Second shown row" }),
    ];
    act(() => {
      qc.setQueryData(["log"], twoRows);
    });
    await waitFor(() => {
      expect(screen.getAllByTestId(/^log-row-existing-/).length).toBe(2);
    });

    // Next update flips existing-b before existing-a AND prepends brand-new row
    act(() => {
      qc.setQueryData(
        ["log"],
        [
          makeRecord({ response_id: "fresh-1", question: "Brand new live request" }),
          twoRows[1],
          twoRows[0],
        ],
      );
    });

    await waitFor(() => {
      expect(screen.getByTestId("log-row-fresh-1")).toBeInTheDocument();
    });

    const orderedDomIds = screen
      .getAllByTestId(/^log-row-/)
      .map((el) => el.getAttribute("data-testid"));
    // fresh-1 slides in at top, while existing-a stays before existing-b (no reordering of existing rows)
    expect(orderedDomIds).toEqual(["log-row-fresh-1", "log-row-existing-a", "log-row-existing-b"]);
    expect(screen.getByTestId("log-row-fresh-1").className).toContain("newRow");

    // Hovering a row freezes prepends until pointer leaves
    fireEvent.mouseEnter(screen.getByTestId("log-row-existing-a"));
    act(() => {
      qc.setQueryData(
        ["log"],
        [
          makeRecord({ response_id: "fresh-2", question: "Deferred while hovering" }),
          makeRecord({ response_id: "fresh-1", question: "Brand new live request" }),
          twoRows[1],
          twoRows[0],
        ],
      );
    });
    expect(screen.queryByTestId("log-row-fresh-2")).not.toBeInTheDocument();

    fireEvent.mouseLeave(screen.getByTestId("log-row-existing-a"));
    await waitFor(() => {
      expect(screen.getByTestId("log-row-fresh-2")).toBeInTheDocument();
    });
  });
});
