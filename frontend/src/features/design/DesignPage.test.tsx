import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { DesignPage } from "./DesignPage";

describe("DesignPage", () => {
  it("renders every token category and primitive showcase on /design", () => {
    render(
      <MemoryRouter
        future={{
          v7_startTransition: true,
          v7_relativeSplatPath: true,
        }}
      >
        <DesignPage />
      </MemoryRouter>,
    );

    expect(screen.getByRole("heading", { name: "Oriel Design Tokens & Kit" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /Brand Sheet/i })).toBeInTheDocument();
    expect(screen.getByText(/Option A · Facet \(Picked\)/i)).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Colors" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Typography" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Spacing Scale" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /Radii/i })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /Motion Durations/i })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Primitive UI Kit" })).toBeInTheDocument();
  });
});
