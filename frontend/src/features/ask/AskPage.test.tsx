import { QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "../../lib/queryClient";
import { AskPage } from "./AskPage";

function renderAsk() {
  const qc = createQueryClient();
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

describe("AskPage", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("loads example chips, traces a guard-blocked routed response, and sends feedback", async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn((url: string) => {
      if (url === "/api/examples") {
        return Promise.resolve(
          new Response(JSON.stringify(["How many seats on Team?"]), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }),
        );
      }
      if (url === "/api/ask") {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              question: "How many seats on Team?",
              qid: "q-team",
              difficulty: "hard",
              ts: 1700000002,
              response_id: "resp-team",
              cache_entry_id: null,
              tenant_id: "default",
              model: "large",
              provider_model: "gpt-4o-mini",
              finish_reason: "stop",
              p_hard: 0.84,
              answer: "Team supports up to 50 seats.",
              correct: null,
              cost_usd: 0.0042,
              baseline_cost_usd: 0.0042,
              baseline_cost_estimated: true,
              tokens_estimated: true,
              latency_ms: 410,
              input_tokens: 680,
              output_tokens: 45,
              cache_hit: false,
              wrong_cache_hit: false,
              attempts: [],
              cache_similarity: 0.92,
              cache_reason: "blocked by slot guard",
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          ),
        );
      }
      if (url === "/api/feedback") {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              ok: true,
              quarantined: false,
              response_id: "resp-team",
              cache_entry_id: null,
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          ),
        );
      }
      return Promise.resolve(new Response(JSON.stringify([]), { status: 200 }));
    });
    vi.stubGlobal("fetch", fetchMock);

    renderAsk();

    const exampleChip = await screen.findByRole("button", { name: "How many seats on Team?" });
    await user.click(exampleChip);

    expect(await screen.findByTestId("decision-trace")).toBeInTheDocument();
    expect(screen.getByTestId("slot-guard-warning")).toBeInTheDocument();
    expect(screen.getByTestId("trace-cost")).toHaveTextContent("$0.0042");
    expect(screen.getByTestId("trace-baseline")).toHaveTextContent("$0.0042 (est.)");
    expect(screen.getByTestId("trace-latency")).toHaveTextContent("410 ms");
    expect(screen.getByText("Team supports up to 50 seats.")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Thumbs down" }));
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/feedback",
        expect.objectContaining({ method: "POST" }),
      );
    });
  });

  it("supports cancelling an in-flight slow request cleanly", async () => {
    const user = userEvent.setup();
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string, init?: RequestInit) => {
        if (url === "/api/examples") {
          return Promise.resolve(
            new Response(JSON.stringify([]), {
              status: 200,
              headers: { "Content-Type": "application/json" },
            }),
          );
        }
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            reject(new DOMException("Aborted", "AbortError"));
          });
        });
      }),
    );

    renderAsk();
    await user.type(screen.getByLabelText("Prompt"), "Slow query");
    await user.click(screen.getByRole("button", { name: "Send prompt" }));

    const cancelButtons = await screen.findAllByRole("button", { name: "Cancel" });
    await user.click(cancelButtons[0]);

    expect(await screen.findByText("Prompt cancelled")).toBeInTheDocument();
  });
});
