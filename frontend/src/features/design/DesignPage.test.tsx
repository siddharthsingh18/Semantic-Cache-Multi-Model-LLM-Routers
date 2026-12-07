import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { DesignPage } from "./DesignPage";

function renderDesign() {
  return render(
    <MemoryRouter
      future={{
        v7_startTransition: true,
        v7_relativeSplatPath: true,
      }}
    >
      <DesignPage />
    </MemoryRouter>,
  );
}

describe("DesignPage", () => {
  it("renders all design token sections and component kit showcase", () => {
    renderDesign();

    expect(screen.getByRole("heading", { name: "LLM Gateway Design Tokens" })).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Brand Identity & Optical Lens System" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Biconvex Aperture Lens" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Slotted Gate Ring" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Planar Prism Wedge" })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "16px brand mark" })).toHaveAttribute("width", "16");
    expect(screen.getByRole("img", { name: "400px optical lens showcase" })).toHaveAttribute(
      "width",
      "400",
    );
    expect(screen.getByAltText("LLM Gateway 1200 by 630 Open Graph social card")).toHaveAttribute(
      "src",
      "/og-card.png",
    );
    expect(screen.getByRole("heading", { name: "Colours & Gradients" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Typography" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Spacing Scale" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Radii" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Shadows, Blurs & Durations" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Component Kit & States" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Back to home/i })).toHaveAttribute("href", "/");
  });

  it("supports keyboard-only navigation and interaction across the component kit", async () => {
    const user = userEvent.setup();
    renderDesign();

    // Pressable GlassCard via keyboard
    const tapCard = screen.getByRole("button", { name: /Pressable Indigo Card/i });
    tapCard.focus();
    expect(tapCard).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(tapCard).toHaveTextContent("1 taps");

    // Chip toggle via keyboard
    const teamChip = screen.getByRole("button", { name: "Team plan" });
    teamChip.focus();
    await user.keyboard(" ");
    expect(teamChip).toHaveAttribute("aria-pressed", "true");

    // Tabs via keyboard ArrowRight
    const overviewTab = screen.getByRole("tab", { name: "Overview" });
    overviewTab.focus();
    await user.keyboard("{ArrowRight}");
    expect(screen.getByRole("tab", { name: "Semantic Cache" })).toHaveAttribute(
      "aria-selected",
      "true",
    );

    // Switch via keyboard Space
    const guardSwitch = screen.getByRole("switch", { name: /Slot guard/i });
    guardSwitch.focus();
    expect(guardSwitch).toHaveAttribute("aria-checked", "true");
    await user.keyboard(" ");
    expect(guardSwitch).toHaveAttribute("aria-checked", "false");

    // Tooltip via keyboard focus + Escape
    const tipTrigger = screen.getByRole("button", { name: /Slot guard info/i });
    act(() => {
      tipTrigger.focus();
    });
    expect(tipTrigger).toHaveFocus();
    expect(screen.getByRole("tooltip")).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();

    // Toast dismiss via keyboard Escape and reopen via button
    const dismissBtn = screen.getByRole("button", { name: /Dismiss Replay complete/i });
    act(() => {
      dismissBtn.focus();
    });
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("status", { name: /Replay complete/i })).not.toBeInTheDocument();
    const reopenBtn = screen.getByRole("button", { name: "Show toast again" });
    act(() => {
      reopenBtn.focus();
    });
    await user.keyboard("{Enter}");
    expect(screen.getByText("Replay complete")).toBeInTheDocument();
  });
});
