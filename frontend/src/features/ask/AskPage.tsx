import { GlassCard } from "../../components";

export function AskPage() {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-6)" }}>
      <h1 style={{ fontSize: "var(--font-size-3xl)" }}>Ask</h1>
      <GlassCard tint="teal">
        <p style={{ color: "var(--color-text-muted)" }}>
          Prompt playground and decision trace ready for Step 6.
        </p>
      </GlassCard>
    </div>
  );
}
