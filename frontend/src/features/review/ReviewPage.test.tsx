import { QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "../../lib/queryClient";
import { SettingsPage } from "../settings/SettingsPage";
import { ReviewPage } from "./ReviewPage";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function renderWithRouter(ui: React.ReactNode) {
  const qc = createQueryClient();
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        {ui}
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const SAMPLE_ACCURACY = {
  estimate: 0.91,
  sample_size: 42,
  ci95: [0.78, 0.96] as [number, number],
  estimated: true,
  daily_spend_usd: 0.084,
  label: "Estimated from shadow evaluation",
  judge_label: "Judge estimate",
  human_labelled: {
    accuracy: 0.8,
    sample_size: 5,
    ci95: [0.376, 0.964] as [number, number],
    label: "Human-labelled",
  },
  agreement: {
    matched_samples: 4,
    agreement_rate: 0.75,
    ci95: [0.3, 0.954] as [number, number],
    label: "Judge vs human agreement",
  },
};

describe("ReviewPage & Settings Shadow Eval (Step 5)", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("renders judge estimate vs human-labelled accuracy, reviews quarantined entries, and updates history", async () => {
    const user = userEvent.setup();
    const reviewPosts: unknown[] = [];
    let queueItems = [
      {
        cache_entry_id: "entry-pro-1",
        response_id: "resp-pro-1",
        tenant_id: "default",
        quarantined_at: 1734700000,
        reason: "feedback",
        question: "What does Pro cost monthly?",
        cached_from: "How much does Pro cost?",
        answer: "Pro is $20/mo.",
        model: "cache",
        cache_similarity: 0.942,
        cache_reason: "hit",
        judge_verdict: "pass",
        shadow_served_ok: true,
      },
      {
        cache_entry_id: "entry-team-2",
        response_id: "resp-team-2",
        tenant_id: "default",
        quarantined_at: 1734700010,
        reason: "feedback",
        question: "What does Team include?",
        cached_from: "What does Pro include?",
        answer: "Wrong tier details.",
        model: "cache",
        cache_similarity: 0.815,
        cache_reason: "hit",
        judge_verdict: "fail",
        shadow_served_ok: false,
      },
    ];
    let historyItems: unknown[] = [];

    vi.stubGlobal(
      "fetch",
      vi.fn((url: string, init?: RequestInit) => {
        if (url.startsWith("/api/review") && (!init?.method || init.method === "GET")) {
          return Promise.resolve(
            jsonResponse({
              queue: queueItems,
              history: historyItems,
              pending_count: queueItems.length,
              accuracy_estimate: SAMPLE_ACCURACY,
            }),
          );
        }
        if (url === "/api/review" && init?.method === "POST") {
          const body = JSON.parse(typeof init.body === "string" ? init.body : "{}") as {
            cache_entry_id: string;
            verdict: "valid_hit" | "wrong_hit";
            unquarantine?: boolean;
            purge?: boolean;
            notes?: string;
          };
          reviewPosts.push(body);
          queueItems = queueItems.filter((q) => q.cache_entry_id !== body.cache_entry_id);
          const saved = {
            ts: 1734700100,
            cache_entry_id: body.cache_entry_id,
            verdict: body.verdict,
            served_ok: body.verdict === "valid_hit",
            judge_verdict: body.verdict === "valid_hit" ? "pass" : "fail",
            reviewer: "operator",
            notes: body.notes ?? "",
            question:
              body.cache_entry_id === "entry-pro-1"
                ? "What does Pro cost monthly?"
                : "What does Team include?",
            unquarantined: Boolean(body.unquarantine),
            purged: Boolean(body.purge),
          };
          historyItems = [saved, ...historyItems];
          return Promise.resolve(
            jsonResponse({
              ok: true,
              review: saved,
              accuracy_estimate: SAMPLE_ACCURACY,
            }),
          );
        }
        return Promise.resolve(jsonResponse({ status: "ok" }));
      }),
    );

    renderWithRouter(<ReviewPage />);

    expect(await screen.findByText("Judge estimate")).toBeInTheDocument();
    expect(screen.getByTestId("review-judge-accuracy")).toHaveTextContent("91.0%");
    expect(screen.getByTestId("review-human-accuracy")).toHaveTextContent("80.0%");
    expect(screen.getByTestId("review-agreement-rate")).toHaveTextContent("75.0%");

    // Approve & Unquarantine first card with notes
    const noteInput = screen.getByLabelText("Review notes for entry-pro-1");
    await user.type(noteInput, "Valid Pro paraphrase");
    const approveBtns = screen.getAllByRole("button", { name: /Approve & Unquarantine/i });
    await user.click(approveBtns[0]);

    await waitFor(() => {
      expect(screen.queryByTestId("review-item-entry-pro-1")).not.toBeInTheDocument();
    });
    expect(reviewPosts[0]).toMatchObject({
      cache_entry_id: "entry-pro-1",
      verdict: "valid_hit",
      unquarantine: true,
      notes: "Valid Pro paraphrase",
    });

    // Confirm Wrong Hit (Purge) on second card -> shows empty state cleanly
    await user.click(screen.getByRole("button", { name: /Confirm Wrong Hit \(Purge\)/i }));
    expect(
      await screen.findByText("No quarantined cache entries awaiting review"),
    ).toBeInTheDocument();
    expect(reviewPosts[1]).toMatchObject({
      cache_entry_id: "entry-team-2",
      verdict: "wrong_hit",
      purge: true,
    });
  });

  it("shows shadow evaluation config snippet and daily cost preview in Settings", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) => {
        if (url === "/api/config") {
          return Promise.resolve(
            jsonResponse({
              mode: "live",
              policy: "large",
              guard: true,
              cache_threshold: 0.72,
              router_threshold: 0.5,
              shadow_eval: {
                enabled: false,
                sample_rate: 0.02,
                daily_spend_cap_usd: 1.0,
                judge_tier: "large",
                estimated_call_cost_usd: 0.002,
              },
              tiers: [],
            }),
          );
        }
        return Promise.resolve(jsonResponse({ n: 0 }));
      }),
    );

    renderWithRouter(<SettingsPage />);

    expect(await screen.findByTestId("shadow-eval-card")).toBeInTheDocument();
    expect(screen.getByTestId("shadow-config-snippet")).toHaveTextContent(
      '"shadow_eval": { "enabled": true',
    );
    expect(screen.getByTestId("shadow-cost-preview")).toHaveTextContent("100 shadow calls/day");
  });
});
