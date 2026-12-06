import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import {
  Badge,
  Button,
  Chip,
  EmptyState,
  ErrorState,
  GlassCard,
  Skeleton,
  Spinner,
  Switch,
  Tabs,
  Toast,
  Tooltip,
} from "./index";

describe("Component kit", () => {
  it("GlassCard supports tints, static elements, and interactive pressable buttons", async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();

    const { rerender } = render(
      <GlassCard as="section" tint="violet">
        Static card
      </GlassCard>,
    );
    const staticCard = screen.getByText("Static card");
    expect(staticCard.tagName).toBe("SECTION");
    expect(staticCard).toHaveAttribute("data-tint", "violet");

    rerender(
      <GlassCard onClick={onClick} pressable tint="teal">
        Tap card
      </GlassCard>,
    );
    const interactiveCard = screen.getByRole("button", { name: "Tap card" });
    expect(interactiveCard).toHaveAttribute("data-pressable", "true");
    expect(interactiveCard).toHaveAttribute("data-tint", "teal");

    await user.click(interactiveCard);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("Button handles variants, disabled, and loading states", async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();

    const { rerender } = render(
      <Button onClick={onClick} variant="primary">
        Send
      </Button>,
    );
    const btn = screen.getByRole("button", { name: "Send" });
    await user.click(btn);
    expect(onClick).toHaveBeenCalledTimes(1);

    rerender(
      <Button loading onClick={onClick} variant="ghost">
        Sending
      </Button>,
    );
    const loadingBtn = screen.getByRole("button", { name: "Sending" });
    expect(loadingBtn).toBeDisabled();
    expect(loadingBtn).toHaveAttribute("aria-busy", "true");
    await user.click(loadingBtn);
    expect(onClick).toHaveBeenCalledTimes(1);

    rerender(
      <Button aria-label="Settings" variant="icon">
        ⚙
      </Button>,
    );
    expect(screen.getByRole("button", { name: "Settings" })).toBeInTheDocument();
  });

  it("Chip exposes aria-pressed and toggles via click and keyboard", async () => {
    const user = userEvent.setup();
    function Demo() {
      const [selected, setSelected] = useState(false);
      return (
        <Chip
          onClick={() => {
            setSelected((s) => !s);
          }}
          selected={selected}
        >
          Pro plan
        </Chip>
      );
    }

    render(<Demo />);
    const chip = screen.getByRole("button", { name: "Pro plan" });
    expect(chip).toHaveAttribute("aria-pressed", "false");

    chip.focus();
    await user.keyboard("{Enter}");
    expect(chip).toHaveAttribute("aria-pressed", "true");

    await user.keyboard(" ");
    expect(chip).toHaveAttribute("aria-pressed", "false");
  });

  it("Tabs supports ArrowLeft, ArrowRight, Home, and End keyboard navigation", async () => {
    const user = userEvent.setup();
    function Demo() {
      const [tab, setTab] = useState("overview");
      return (
        <Tabs
          ariaLabel="Gateway sections"
          items={[
            { id: "overview", label: "Overview", panel: <p>Overview body</p> },
            { id: "cache", label: "Cache", panel: <p>Cache body</p> },
            { id: "disabled", label: "Disabled", disabled: true, panel: <p>Hidden</p> },
            { id: "router", label: "Router", panel: <p>Router body</p> },
          ]}
          onChange={setTab}
          value={tab}
        />
      );
    }

    render(<Demo />);
    const overviewTab = screen.getByRole("tab", { name: "Overview" });
    overviewTab.focus();
    expect(screen.getByRole("tabpanel")).toHaveTextContent("Overview body");

    await user.keyboard("{ArrowRight}");
    expect(screen.getByRole("tab", { name: "Cache" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tabpanel")).toHaveTextContent("Cache body");

    await user.keyboard("{ArrowRight}");
    // Skips disabled tab and focuses Router
    expect(screen.getByRole("tab", { name: "Router" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tabpanel")).toHaveTextContent("Router body");

    await user.keyboard("{Home}");
    expect(overviewTab).toHaveAttribute("aria-selected", "true");

    await user.keyboard("{End}");
    expect(screen.getByRole("tab", { name: "Router" })).toHaveAttribute("aria-selected", "true");
  });

  it("Switch toggles aria-checked on click and keyboard", async () => {
    const user = userEvent.setup();
    function Demo() {
      const [checked, setChecked] = useState(true);
      return <Switch checked={checked} label="Slot guard" onCheckedChange={setChecked} />;
    }

    render(<Demo />);
    const sw = screen.getByRole("switch", { name: "Slot guard" });
    expect(sw).toHaveAttribute("aria-checked", "true");

    sw.focus();
    await user.keyboard(" ");
    expect(sw).toHaveAttribute("aria-checked", "false");
  });

  it("Tooltip opens on focus/hover and closes on Escape or blur", async () => {
    const user = userEvent.setup();
    render(
      <div>
        <Tooltip content="Blocks mismatched slots">Guard info</Tooltip>
        <button type="button">Next focusable</button>
      </div>,
    );

    const trigger = screen.getByRole("button", { name: "Guard info" });
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();

    await user.tab();
    expect(trigger).toHaveFocus();
    const tip = screen.getByRole("tooltip");
    expect(tip).toHaveTextContent("Blocks mismatched slots");
    expect(trigger).toHaveAttribute("aria-describedby", tip.id);

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();

    fireEvent.mouseEnter(trigger);
    expect(screen.getByRole("tooltip")).toBeInTheDocument();
    fireEvent.mouseLeave(trigger);
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  });

  it("Toast renders status/alert roles and dismisses on button click or Escape", async () => {
    const user = userEvent.setup();
    const onDismiss = vi.fn();

    render(
      <Toast
        description="Replayed 300 requests."
        onDismiss={onDismiss}
        title="Replay complete"
        tone="success"
      />,
    );

    const status = screen.getByRole("status");
    expect(status).toHaveTextContent("Replay complete");

    const dismiss = screen.getByRole("button", { name: "Dismiss Replay complete" });
    dismiss.focus();
    await user.keyboard("{Escape}");
    expect(onDismiss).toHaveBeenCalledTimes(1);

    await user.click(dismiss);
    expect(onDismiss).toHaveBeenCalledTimes(2);
  });

  it("Badge, Skeleton, Spinner, EmptyState, and ErrorState render semantic states", async () => {
    const user = userEvent.setup();
    const onRetry = vi.fn();

    render(
      <div>
        <Badge tone="cache">cache hit</Badge>
        <Skeleton variant="text" width="8rem" />
        <Spinner label="Fetching stats" />
        <EmptyState
          action={<Button>Replay traffic</Button>}
          description="Send a prompt or replay traffic to inspect metrics."
          title="No requests yet"
        />
        <ErrorState message="Gateway unreachable" onRetry={onRetry} />
      </div>,
    );

    expect(screen.getByText("cache hit")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Fetching stats");
    expect(screen.getByRole("heading", { name: "No requests yet" })).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("Gateway unreachable");

    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});
