import { QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppRoutes } from "./App";
import { clearAuthCredentials, getAuthCredentials } from "../lib/authStore";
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
  });
});
