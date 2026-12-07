import { QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ErrorBoundary } from "../components";
import { clearAuthCredentials } from "../lib/authStore";
import { createQueryClient } from "../lib/queryClient";
import { AppRoutes } from "./App";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function renderWithRouter(initialPath = "/") {
  const qc = createQueryClient();
  qc.setDefaultOptions({ queries: { retry: false } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter
        future={{
          v7_startTransition: true,
          v7_relativeSplatPath: true,
        }}
        initialEntries={[initialPath]}
      >
        <AppRoutes />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("AppShell & routes", () => {
  afterEach(() => {
    cleanup();
    clearAuthCredentials();
    vi.restoreAllMocks();
  });

  it("renders status dot, floating nav, and routes /, /ask, /log, /settings", async () => {
    const user = userEvent.setup();
    vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith("/healthz")) return Promise.resolve(jsonResponse({ status: "ok" }));
      if (url.endsWith("/api/stats")) return Promise.resolve(jsonResponse({ n: 0 }));
      if (url.endsWith("/api/log")) return Promise.resolve(jsonResponse([]));
      return Promise.resolve(jsonResponse({ error: "Not found" }, 404));
    });

    renderWithRouter("/");

    expect(
      await screen.findByRole("heading", { name: /Spend less\. Answer faster\./i }),
    ).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByTestId("connection-badge")).toHaveTextContent("live");
    });
    expect(await screen.findByRole("heading", { name: "No traffic yet" })).toBeInTheDocument();

    await user.click(screen.getByRole("link", { name: /Ask/i }));
    expect(
      await screen.findByRole("heading", { name: "Ask through the gateway" }),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("link", { name: /Log/i }));
    expect(await screen.findByRole("heading", { name: "No requests logged" })).toBeInTheDocument();

    await user.click(screen.getByRole("link", { name: /Settings/i }));
    expect(
      await screen.findByRole("heading", { name: /Settings & Credentials/i }),
    ).toBeInTheDocument();
  });

  it("shows clear 401/403 state pointing to Settings when admin auth is missing", async () => {
    const user = userEvent.setup();
    vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith("/healthz")) return Promise.resolve(jsonResponse({ status: "ok" }));
      if (url.endsWith("/api/stats")) return Promise.resolve(jsonResponse({ n: 0 }));
      if (url.endsWith("/api/replay")) {
        return Promise.resolve(jsonResponse({ error: "Admin credentials required" }, 401));
      }
      return Promise.resolve(jsonResponse({}));
    });

    renderWithRouter("/");
    await waitFor(() => {
      expect(screen.getByTestId("connection-badge")).toHaveTextContent("live");
    });
    const replayBtn = await screen.findByRole("button", { name: "Replay 300" });
    await user.click(replayBtn);

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("HTTP 401");
    expect(alert).toHaveTextContent("Admin credentials required");
    const settingsLink = screen.getByRole("link", { name: /Open Settings/i });
    expect(settingsLink).toHaveAttribute("href", "/settings");

    await user.click(settingsLink);
    await waitFor(() => {
      expect(screen.getByRole("heading", { name: /Settings & Credentials/i })).toBeInTheDocument();
    });
  });

  it("ErrorBoundary catches child render errors and lets the user reload", () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    function Boom(): never {
      throw new Error("Simulated render crash");
    }

    render(
      <ErrorBoundary>
        <Boom />
      </ErrorBoundary>,
    );

    expect(screen.getByRole("alert")).toHaveTextContent("Simulated render crash");
    expect(screen.getByRole("button", { name: "Reload" })).toBeInTheDocument();
    errSpy.mockRestore();
  });
});
