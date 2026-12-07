import { QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  clearAuthCredentials,
  getAuthCredentials,
  reloadAuthCredentialsFromSession,
} from "../../lib/authStore";
import { createQueryClient } from "../../lib/queryClient";
import type { StatsPopulatedResponse } from "../../lib/types";
import { SettingsPage } from "./SettingsPage";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const SIMULATED_STATS: StatsPopulatedResponse = {
  n: 300,
  cost: 0.53,
  baseline: 5.23,
  baseline_cost_estimated: false,
  savings: 0.8986,
  hit_rate: 0.87,
  p50: 4,
  p95: 280,
  accuracy: 0.951,
  split: { cache: 261, small: 24, large: 15 },
  wrong_cache_hits: 0,
  blocked: 14,
  cache_errors: 0,
  cum_cost: [0.1, 0.53],
  cum_base: [2.5, 5.23],
  latencies: [4, 280],
  guard: true,
};

function renderSettings() {
  const qc = createQueryClient();
  qc.setDefaultOptions({ queries: { retry: false } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <SettingsPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("SettingsPage", () => {
  afterEach(() => {
    cleanup();
    clearAuthCredentials();
    window.sessionStorage.clear();
    vi.restoreAllMocks();
  });

  it("renders password inputs and keeps credentials in memory unless 'Remember for this tab' uses sessionStorage", async () => {
    const user = userEvent.setup();
    vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith("/healthz")) return Promise.resolve(jsonResponse({ status: "ok" }));
      if (url.endsWith("/api/stats")) return Promise.resolve(jsonResponse({ n: 0 }));
      return Promise.resolve(jsonResponse({}));
    });

    renderSettings();

    const apiKeyInput = screen.getByLabelText("API Key (X-API-Key)");
    const adminInput = screen.getByLabelText(/Admin Token \(X-Admin-Token/i);
    expect(apiKeyInput).toHaveAttribute("type", "password");
    expect(adminInput).toHaveAttribute("type", "password");

    await user.type(apiKeyInput, "gw-key-123");
    await user.type(adminInput, "adm-secret");
    await user.click(screen.getByRole("button", { name: "Save in memory" }));

    expect(getAuthCredentials()).toMatchObject({
      apiKey: "gw-key-123",
      adminToken: "adm-secret",
      rememberInTab: false,
    });
    expect(window.sessionStorage.getItem("gateway.tabAuth.v1")).toBeNull();

    // Enable 'Remember for this tab' -> writes sessionStorage only
    const rememberSwitch = screen.getByRole("switch", { name: /Remember for this tab/i });
    await user.click(rememberSwitch);

    expect(window.sessionStorage.getItem("gateway.tabAuth.v1")).toContain("gw-key-123");

    // Simulate hydrating in same tab
    reloadAuthCredentialsFromSession();
    expect(getAuthCredentials().rememberInTab).toBe(true);
    expect(getAuthCredentials().adminToken).toBe("adm-secret");

    // Clear removes from both memory and sessionStorage
    await user.click(screen.getByRole("button", { name: "Clear" }));
    expect(getAuthCredentials().apiKey).toBe("");
    expect(window.sessionStorage.getItem("gateway.tabAuth.v1")).toBeNull();
  });

  it("shows distinct mode banners for simulated vs live mode and disables unexposed policy controls", async () => {
    let statsBody: unknown = SIMULATED_STATS;
    vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith("/healthz")) return Promise.resolve(jsonResponse({ status: "ok" }));
      if (url.endsWith("/api/stats")) return Promise.resolve(jsonResponse(statsBody));
      return Promise.resolve(jsonResponse({}));
    });

    renderSettings();

    expect(
      await screen.findByText("Simulated models: accuracy figures are not from real LLMs"),
    ).toBeInTheDocument();

    // Slot guard is exposed via populated stats; threshold stays disabled with explanation
    const guardSwitch = screen.getByRole("switch", { name: /Guard on/i });
    expect(guardSwitch).toBeEnabled();
    const thresholdSlider = screen.getByLabelText("Similarity threshold");
    expect(thresholdSlider).toBeDisabled();
    expect(screen.getByText(/does not expose a runtime endpoint/i)).toBeInTheDocument();

    // Switch to live mode
    cleanup();
    statsBody = {
      ...SIMULATED_STATS,
      accuracy: null,
      wrong_cache_hits: null,
      baseline_cost_estimated: true,
    };
    renderSettings();

    expect(await screen.findByText("Baseline cost is an estimate")).toBeInTheDocument();

    // Empty stats -> slot guard also disabled with explanation
    cleanup();
    statsBody = { n: 0 };
    renderSettings();

    expect(await screen.findByRole("switch", { name: "Not exposed" })).toBeDisabled();
    expect(
      screen.getByText(/does not expose slot guard status before traffic is recorded/i),
    ).toBeInTheDocument();
  });

  it("gates Replay, Reset, and Purge cache behind confirmation dialogs and surfaces 401/403 messages", async () => {
    const user = userEvent.setup();
    let purgeStatus = 401;
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith("/healthz")) return Promise.resolve(jsonResponse({ status: "ok" }));
      if (url.endsWith("/api/stats")) return Promise.resolve(jsonResponse(SIMULATED_STATS));
      if (url.endsWith("/api/replay")) {
        return Promise.resolve(jsonResponse({ error: "Invalid admin credentials" }, 403));
      }
      if (url.endsWith("/api/admin/purge")) {
        if (purgeStatus === 401) {
          return Promise.resolve(jsonResponse({ error: "Admin credentials required" }, 401));
        }
        return Promise.resolve(
          jsonResponse({ ok: true, deleted_entries: 4, entry_id: null, namespace: "team" }),
        );
      }
      if (url.endsWith("/api/reset")) {
        return Promise.resolve(jsonResponse({ ok: true }));
      }
      return Promise.resolve(jsonResponse({}));
    });

    renderSettings();

    // Cancel Reset confirmation -> does not call /api/reset
    await user.click(await screen.findByRole("button", { name: "Reset gateway" }));
    const resetDialog = screen.getByRole("alertdialog");
    expect(within(resetDialog).getByText("Reset gateway cache and log?")).toBeInTheDocument();
    await user.click(within(resetDialog).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(fetchSpy).not.toHaveBeenCalledWith("/api/reset", expect.anything());

    // Confirm Replay -> 403 error message
    await user.click(screen.getByRole("button", { name: "Replay 300 requests" }));
    await user.click(
      within(screen.getByRole("alertdialog")).getByRole("button", { name: "Confirm" }),
    );
    const replayAlert = await screen.findByRole("alert");
    expect(replayAlert).toHaveTextContent("HTTP 403");
    expect(replayAlert).toHaveTextContent("Invalid admin credentials");

    // Purge cache: enter namespace, confirm -> 401 first, then succeed
    await user.type(screen.getByLabelText(/Namespace/i), "team");
    await user.click(screen.getByRole("button", { name: "Purge cache" }));
    await user.click(
      within(screen.getByRole("alertdialog")).getByRole("button", { name: "Confirm" }),
    );
    await waitFor(() => {
      const alerts = screen.getAllByRole("alert");
      expect(alerts.some((a) => /HTTP 401/i.test(a.textContent))).toBe(true);
    });

    purgeStatus = 200;
    await user.click(screen.getByRole("button", { name: "Purge cache" }));
    await user.click(
      within(screen.getByRole("alertdialog")).getByRole("button", { name: "Confirm" }),
    );
    expect(await screen.findByText("Cache purged")).toBeInTheDocument();
    expect(screen.getByText("Removed 4 cache entries.")).toBeInTheDocument();
  });
});
