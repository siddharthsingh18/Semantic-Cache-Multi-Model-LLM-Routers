import { AuthErrorBanner, GlassCard } from "../../components";
import { useStats } from "../../lib/queries";
import { isPopulatedStats } from "../../lib/types";

export function OverviewPage() {
  const stats = useStats();

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-6)" }}>
      <h1 style={{ fontSize: "var(--font-size-3xl)" }}>Overview</h1>
      {stats.isError && !stats.data && (
        <AuthErrorBanner
          error={stats.error}
          onRetry={() => {
            void stats.refetch();
          }}
          retrying={stats.isFetching}
          title="Stats unavailable"
        />
      )}
      <GlassCard tint="violet">
        <p style={{ color: "var(--color-text-muted)" }}>
          {isPopulatedStats(stats.data)
            ? `${stats.data.n} recorded requests`
            : "Overview metrics ready for Step 5."}
        </p>
      </GlassCard>
    </div>
  );
}
