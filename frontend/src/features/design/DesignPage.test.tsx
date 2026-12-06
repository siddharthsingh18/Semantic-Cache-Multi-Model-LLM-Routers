import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { DesignPage } from "./DesignPage";

describe("DesignPage", () => {
  it("renders all design token sections and navigation link", () => {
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

    expect(screen.getByRole("heading", { name: "LLM Gateway Design Tokens" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Colours & Gradients" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Typography" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Spacing Scale" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Radii" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Shadows, Blurs & Durations" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Back to home/i })).toHaveAttribute("href", "/");
  });
});
