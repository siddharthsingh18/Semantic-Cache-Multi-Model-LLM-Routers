import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../lib/api";
import { AuthErrorBanner } from "./AuthErrorBanner";
import { BrandMark } from "./BrandMark";
import { EmptyState } from "./EmptyState";
import { ErrorState } from "./ErrorState";
import { Skeleton } from "./Skeleton";
import { StateIllustration } from "./StateIllustration";
import { type StateIllustrationKind, classifyErrorIllustration } from "./errorIllustration";

const ALL_KINDS: StateIllustrationKind[] = [
  "empty-dashboard",
  "empty-log",
  "offline",
  "server-error",
  "unauthorised",
];

describe("StateIllustration, loading BrandMark, and aurora Skeleton", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("renders all 5 original soft-gradient SVG illustrations with unique defs IDs", () => {
    const { container } = render(
      <div>
        {ALL_KINDS.map((kind) => (
          <StateIllustration decorative={false} key={kind} kind={kind} />
        ))}
      </div>,
    );

    const svgs = container.querySelectorAll<SVGSVGElement>("svg[data-illustration]");
    expect(svgs).toHaveLength(5);

    const gradIds = Array.from(
      container.querySelectorAll("defs linearGradient, defs radialGradient"),
    ).map((el) => el.id);
    expect(gradIds.length).toBeGreaterThanOrEqual(25);
    expect(new Set(gradIds).size).toBe(gradIds.length);
  });

  it("maps HTTP 401/403, network/timeout offline, and 5xx server errors to the matching brand illustration", () => {
    const authErr = new ApiError("Invalid token", { kind: "auth", status: 401 });
    const offlineErr = new ApiError("Network down", { kind: "network", status: null });
    const serverErr = new ApiError("Upstream 503", { kind: "server", status: 503 });

    expect(classifyErrorIllustration(authErr)).toBe("unauthorised");
    expect(classifyErrorIllustration(offlineErr)).toBe("offline");
    expect(classifyErrorIllustration(serverErr)).toBe("server-error");

    const { container } = render(
      <MemoryRouter future={{ v7_relativeSplatPath: true, v7_startTransition: true }}>
        <EmptyState illustration="empty-log" title="No log rows" />
        <AuthErrorBanner error={authErr} />
        <AuthErrorBanner error={offlineErr} />
        <ErrorState illustration="server-error" message="500 failure" />
      </MemoryRouter>,
    );

    expect(container.querySelector('[data-illustration="empty-log"]')).toBeInTheDocument();
    expect(container.querySelector('[data-illustration="unauthorised"]')).toBeInTheDocument();
    expect(container.querySelector('[data-illustration="offline"]')).toBeInTheDocument();
    expect(container.querySelector('[data-illustration="server-error"]')).toBeInTheDocument();
  });

  it("renders Skeleton with aurora shimmer and BrandMark in loading state unless reduced motion", () => {
    const mm = vi.spyOn(window, "matchMedia").mockImplementation(
      (query: string) =>
        ({
          matches: false,
          media: query,
          onchange: null,
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
          dispatchEvent: vi.fn(),
        }) as unknown as MediaQueryList,
    );

    const { container } = render(
      <div>
        <BrandMark animated label="Loading mark" loading size={32} />
        <Skeleton data-testid="aurora-skel" variant="rect" width="10rem" />
      </div>,
    );

    expect(screen.getByRole("img", { name: "Loading mark" })).toHaveAttribute(
      "data-loading",
      "true",
    );
    expect(container.querySelector('[data-shimmer="aurora"]')).toBeInTheDocument();

    cleanup();
    mm.mockImplementation(
      (query: string) =>
        ({
          matches: query.includes("prefers-reduced-motion"),
          media: query,
          onchange: null,
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
          dispatchEvent: vi.fn(),
        }) as unknown as MediaQueryList,
    );

    render(
      <div>
        <BrandMark animated label="Loading mark" loading size={32} />
        <Skeleton data-testid="aurora-skel" variant="rect" width="10rem" />
      </div>,
    );

    expect(screen.getByRole("img", { name: "Loading mark" })).toHaveAttribute(
      "data-animated",
      "false",
    );
  });
});
