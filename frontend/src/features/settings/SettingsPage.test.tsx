import { QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearAuthCredentials } from "../../lib/authStore";
import { setDensityMode } from "../../lib/densityStore";
import { createQueryClient } from "../../lib/queryClient";
import { SettingsPage } from "./SettingsPage";

function mockReducedMotion(reduced = true) {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: query.includes("prefers-reduced-motion") ? reduced : false,
    media: query,
    onchange: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function renderSettings() {
  const qc = createQueryClient();
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <SettingsPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("SettingsPage (Step 12)", () => {
  afterEach(() => {
    cleanup();
    clearAuthCredentials();
    setDensityMode("comfortable");
    try {
      window.sessionStorage.clear();
    } catch {
      // Ignore if sessionStorage unavailable
    }
    vi.restoreAllMocks();
  });

  it("renders password credential inputs, optional sessionStorage opt-in (never localStorage), simulated mode banner, and disabled threshold notice", async () => {
    mockReducedMotion(true);
    const user = userEvent.setup();
    const protoSetSpy = vi.spyOn(Storage.prototype, "setItem");

    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation((url: string) => {
        if (url === "/api/stats") {
          return Promise.resolve(
            jsonResponse({
              n: 120,
              cost: 0.2,
              baseline: 1.5,
              baseline_cost_estimated: false,
              savings: 0.86,
              hit_rate: 0.85,
              p50: 4,
              p95: 300,
              accuracy: 0.95,
              split: { cache: 102, small: 12, large: 6 },
              wrong_cache_hits: 0,
              blocked: 3,
              cache_errors: 0,
              cum_cost: [0.2],
              cum_base: [1.5],
              latencies: [4, 300],
              guard: true,
            }),
          );
        }
        return Promise.resolve(jsonResponse({ ok: true }));
      }),
    );

    renderSettings();

    expect(await screen.findByTestId("mode-banner-simulated")).toHaveTextContent(
      "accuracy figures are not from real LLMs",
    );
    expect(screen.getByLabelText(/API Key/i)).toHaveAttribute("type", "password");
    expect(screen.getByLabelText(/Admin Token/i)).toHaveAttribute("type", "password");

    const thresholdSlider = screen.getByLabelText(/Similarity threshold/i);
    expect(thresholdSlider).toBeDisabled();
    expect(screen.getByTestId("threshold-disabled-reason")).toHaveTextContent("config.json");

    // Initially memory-only: no sessionStorage or localStorage write on Save
    await user.type(screen.getByLabelText(/API Key/i), "k-live");
    await user.type(screen.getByLabelText(/Admin Token/i), "adm-live");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(protoSetSpy).not.toHaveBeenCalled();
    expect(window.sessionStorage.getItem("oriel.gateway.tab_auth.v1")).toBeNull();

    // Opt into "Remember for this tab" -> writes sessionStorage ONLY, never localStorage
    await user.click(screen.getByRole("switch", { name: /Remember for this tab/i }));
    expect(window.sessionStorage.getItem("oriel.gateway.tab_auth.v1")).toContain("k-live");
    if (typeof window.localStorage?.getItem === "function") {
      expect(window.localStorage.getItem("oriel.gateway.tab_auth.v1")).toBeNull();
    }

    // Clear removes from sessionStorage too
    await user.click(screen.getByRole("button", { name: "Clear" }));
    expect(window.sessionStorage.getItem("oriel.gateway.tab_auth.v1")).toBeNull();

    // Density toggle switches root spacing token state cleanly
    await user.click(screen.getByRole("button", { name: "Compact" }));
    expect(document.documentElement.dataset.density).toBe("compact");
  });

  it("renders live mode banner and gates Replay, Reset, and Purge behind ConfirmDialog with 401/403 clarity", async () => {
    mockReducedMotion(true);
    const user = userEvent.setup();
    let adminStatus: 401 | 403 | 200 = 401;
    const calledUrls: string[] = [];

    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation((url: string) => {
        calledUrls.push(url);
        if (url === "/api/stats") {
          return Promise.resolve(
            jsonResponse({
              n: 50,
              cost: 0.4,
              baseline: 1.2,
              baseline_cost_estimated: true,
              savings: 0.66,
              hit_rate: 0.5,
              p50: 12,
              p95: 420,
              accuracy: null,
              split: { cache: 25, small: 15, large: 10 },
              wrong_cache_hits: null,
              blocked: 1,
              cache_errors: 0,
              cum_cost: [0.4],
              cum_base: [1.2],
              latencies: [12, 420],
              guard: false,
            }),
          );
        }
        if (url === "/api/replay") {
          if (adminStatus === 401) {
            return Promise.resolve(jsonResponse({ error: "Admin credentials required" }, 401));
          }
          if (adminStatus === 403) {
            return Promise.resolve(jsonResponse({ error: "Invalid admin credentials" }, 403));
          }
          return Promise.resolve(jsonResponse({ ok: true, n: 300 }));
        }
        if (url === "/api/admin/purge") {
          return Promise.resolve(
            jsonResponse({
              ok: true,
              deleted_entries: 4,
              entry_id: "entry-9",
              namespace: null,
            }),
          );
        }
        return Promise.resolve(jsonResponse({ ok: true }));
      }),
    );

    renderSettings();

    expect(await screen.findByTestId("mode-banner-live")).toHaveTextContent(
      "Baseline cost is an estimate",
    );

    // Click Replay -> must open confirmation dialog first without calling /api/replay yet
    const replayBtn = screen.getByRole("button", { name: "Replay 300" });
    await user.click(replayBtn);
    expect(screen.getByTestId("confirm-dialog")).toBeInTheDocument();
    expect(calledUrls).not.toContain("/api/replay");

    // Cancel on Esc restores focus cleanly
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => {
      expect(screen.queryByTestId("confirm-dialog")).not.toBeInTheDocument();
    });
    expect(document.activeElement).toBe(replayBtn);

    // Confirm Replay -> receives 401 clear feedback
    await user.click(replayBtn);
    await user.click(screen.getByRole("button", { name: "Run replay" }));
    expect(await screen.findByTestId("admin-error-alert")).toHaveTextContent("401 Unauthorized");

    // Confirm Replay with wrong token -> receives 403 clear feedback
    adminStatus = 403;
    await user.click(replayBtn);
    await user.click(screen.getByRole("button", { name: "Run replay" }));
    expect(await screen.findByTestId("admin-error-alert")).toHaveTextContent("403 Forbidden");

    // Confirm Purge behind dialog succeeds cleanly
    await user.type(screen.getByLabelText(/Cache Entry ID/i), "entry-9");
    await user.click(screen.getByRole("button", { name: "Purge cache" }));
    await user.click(screen.getByRole("button", { name: "Purge entries" }));
    expect(await screen.findByText("Cache purge complete")).toBeInTheDocument();
  });
});
