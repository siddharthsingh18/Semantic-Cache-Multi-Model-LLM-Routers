import { GlassCard } from "../../components";

export function LogPage() {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-6)" }}>
      <h1 style={{ fontSize: "var(--font-size-3xl)" }}>Request Log</h1>
      <GlassCard tint="indigo">
        <p style={{ color: "var(--color-text-muted)" }}>
          Searchable request history and trace drawer ready for Step 8.
        </p>
      </GlassCard>
    </div>
  );
}
