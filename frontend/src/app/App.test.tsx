import { QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppRoutes } from "./App";
import { clearAuthCredentials, getAuthCredentials } from "../lib/authStore";
import { setDensityMode, setRailCollapsed } from "../lib/densityStore";
import { createQueryClient } from "../lib/queryClient";

function renderApp(initialPath = "/") {
  const qc = createQueryClient();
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
    setDensityMode("comfortable");
    setRailCollapsed(false);
    vi.restoreAllMocks();
  });

  it("renders health pill, routes /, /ask, /log, /settings, and links 401 errors to Settings", async () => {
    const user = userEvent.setup();
    const setItemSpy = vi.spyOn(Storage.prototype, "setItem");
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) => {
        if (url === "/healthz") {
          return Promise.resolve(
            new Response(JSON.stringify({ status: "ok" }), {
              status: 200,
              headers: { "Content-Type": "application/json" },
            }),
          );
        }
        return Promise.resolve(
          new Response(JSON.stringify({ error: "API key required" }), {
            status: 401,
            headers: { "Content-Type": "application/json" },
          }),
        );
      }),
    );

    renderApp("/");

    await waitFor(() => {
      expect(screen.getByTestId("health-pill")).toHaveTextContent("live");
    });

    await waitFor(() => {
      expect(screen.getByRole("link", { name: /Open Settings/i })).toHaveAttribute(
        "href",
        "/settings",
      );
    });

    await user.click(screen.getByRole("link", { name: /Ask/i }));
    expect(
      await screen.findByRole("heading", { name: "Ask" }, { timeout: 4000 }),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("link", { name: /Log/i }));
    expect(
      await screen.findByRole("heading", { name: "Request Log" }, { timeout: 4000 }),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("link", { name: /^Settings$/i }));
    await user.type(
      await screen.findByLabelText(/API Key/i, {}, { timeout: 4000 }),
      "secret-token",
    );
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(getAuthCredentials().apiKey).toBe("secret-token");
    expect(setItemSpy).not.toHaveBeenCalled();
  }, 10_000);

  it("opens Command Palette (Cmd/Ctrl+K), Shortcuts Help (?), and collapses desktop rail ([)", async () => {
    const user = userEvent.setup();
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) => {
        if (url === "/healthz") {
          return Promise.resolve(
            new Response(JSON.stringify({ status: "ok" }), {
              status: 200,
              headers: { "Content-Type": "application/json" },
            }),
          );
        }
        return Promise.resolve(
          new Response(JSON.stringify({ n: 0 }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }),
        );
      }),
    );

    renderApp("/");
    await waitFor(() => {
      expect(screen.getByTestId("health-pill")).toHaveTextContent("live");
    });

    // Ctrl+K opens accessible Command Palette
    await user.keyboard("{Control>}k{/Control}");
    const input = await screen.findByTestId("command-palette-input");
    expect(input).toHaveAttribute("role", "combobox");

    await user.type(input, "Compact");
    await user.keyboard("{Enter}");
    expect(document.documentElement.dataset.density).toBe("compact");
    await waitFor(() => {
      expect(screen.queryByTestId("command-palette")).not.toBeInTheDocument();
    });

    // ? opens Shortcuts Help and Esc closes
    await user.keyboard("?");
    expect(await screen.findByTestId("shortcuts-modal")).toBeInTheDocument();
    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(screen.queryByTestId("shortcuts-modal")).not.toBeInTheDocument();
    });

    // [ toggles rail collapse attribute (escaped as '[[' in userEvent.keyboard)
    await user.keyboard("[[");
    expect(document.documentElement.dataset.railCollapsed).toBe("true");
  });

  it("renders the designed 404 route for unknown paths and syncs document title", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.resolve(
          new Response(JSON.stringify({ status: "ok" }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }),
        ),
      ),
    );

    renderApp("/nonexistent-view");

    expect(
      await screen.findByRole("heading", { name: /This path isn't routed/i }, { timeout: 4000 }),
    ).toBeInTheDocument();
    expect(screen.getByText("/nonexistent-view")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Return to Overview/i })).toHaveAttribute("href", "/");
    expect(document.title).toBe("Route not found · Oriel");
  });
});
