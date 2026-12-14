import { act, render, screen } from "@testing-library/react";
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

describe("Component UI kit", () => {
  it("renders GlassCard tints, pressable button behavior, and static tags", async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    const { rerender } = render(
      <GlassCard as="section" tint="violet">
        Static
      </GlassCard>,
    );
    const section = screen.getByText("Static");
    expect(section.tagName).toBe("SECTION");
    expect(section).toHaveAttribute("data-tint", "violet");

    rerender(
      <GlassCard onClick={onClick} pressable tint="teal">
        Tap card
      </GlassCard>,
    );
    const btn = screen.getByRole("button", { name: "Tap card" });
    expect(btn).toHaveAttribute("data-pressable", "true");
    await user.click(btn);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("supports Button variants, loading state, Chip aria-pressed, and Switch", async () => {
    const user = userEvent.setup();
    const onSend = vi.fn();

    function Demo() {
      const [selected, setSelected] = useState(false);
      const [checked, setChecked] = useState(true);
      return (
        <div>
          <Button onClick={onSend} variant="primary">
            Send
          </Button>
          <Button loading variant="ghost">
            Sending
          </Button>
          <Chip
            onClick={() => {
              setSelected((s) => !s);
            }}
            selected={selected}
          >
            Hits
          </Chip>
          <Switch checked={checked} label="Slot guard" onCheckedChange={setChecked} />
        </div>
      );
    }

    render(<Demo />);
    await user.click(screen.getByRole("button", { name: "Send" }));
    expect(onSend).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Sending" })).toBeDisabled();

    const chip = screen.getByRole("button", { name: "Hits" });
    expect(chip).toHaveAttribute("aria-pressed", "false");
    await user.click(chip);
    expect(chip).toHaveAttribute("aria-pressed", "true");

    const sw = screen.getByRole("switch", { name: "Slot guard" });
    expect(sw).toHaveAttribute("aria-checked", "true");
    await user.click(sw);
    expect(sw).toHaveAttribute("aria-checked", "false");
  });

  it("navigates Tabs with ArrowRight, skips disabled tabs, and supports Home/End", async () => {
    const user = userEvent.setup();
    function Demo() {
      const [tab, setTab] = useState("a");
      return (
        <Tabs
          ariaLabel="Sections"
          items={[
            { id: "a", label: "First", panel: <p>First body</p> },
            { id: "b", label: "Disabled", disabled: true, panel: <p>Hidden</p> },
            { id: "c", label: "Last", panel: <p>Last body</p> },
          ]}
          onChange={setTab}
          value={tab}
        />
      );
    }

    render(<Demo />);
    const first = screen.getByRole("tab", { name: "First" });
    first.focus();
    await user.keyboard("{ArrowRight}");
    expect(screen.getByRole("tab", { name: "Last" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tabpanel")).toHaveTextContent("Last body");

    await user.keyboard("{Home}");
    expect(first).toHaveAttribute("aria-selected", "true");
    await user.keyboard("{End}");
    expect(screen.getByRole("tab", { name: "Last" })).toHaveAttribute("aria-selected", "true");
  });

  it("renders Badge, Skeleton, Spinner, EmptyState, ErrorState retry, Tooltip, and Toast", async () => {
    const user = userEvent.setup();
    const onRetry = vi.fn();
    const onDismiss = vi.fn();

    render(
      <div>
        <Badge tone="cache">hit</Badge>
        <Skeleton height="1rem" width="4rem" />
        <Spinner />
        <EmptyState description="Nothing here." title="Empty" />
        <ErrorState message="Failed." onRetry={onRetry} />
        <Tooltip content="Extra hint">
          <button type="button">Trigger</button>
        </Tooltip>
        <Toast open onDismiss={onDismiss} title="Saved" />
      </div>,
    );

    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(onRetry).toHaveBeenCalledTimes(1);

    const trigger = screen.getByRole("button", { name: "Trigger" });
    act(() => {
      trigger.focus();
    });
    expect(screen.getByRole("tooltip")).toHaveTextContent("Extra hint");
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Dismiss Saved" }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});
