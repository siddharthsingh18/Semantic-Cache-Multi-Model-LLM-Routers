import { AuthErrorBanner, Badge, Button, EmptyState, GlassCard, Skeleton } from "../../components";
import { useReplay, useReset, useStats } from "../../lib/queries";
import { isPopulatedStats } from "../../lib/types";
import styles from "../RoutePlaceholder.module.css";

export function OverviewPage() {
  const stats = useStats();
  const replay = useReplay();
  const reset = useReset();

  return (
    <section aria-labelledby="overview-title" className={styles.stack}>
      <GlassCard className={styles.stack}>
        <div className={styles.metaRow}>
          <Badge tone="cache">Route: /</Badge>
          <h2 className={styles.heading} id="overview-title">
            Overview
          </h2>
        </div>
        <p className={styles.lead}>
          Placeholder overview connected to <code>GET /api/stats</code>,{" "}
          <code>POST /api/replay</code>, and <code>POST /api/reset</code>.
        </p>

        {stats.isPending && (
          <div aria-busy="true" className={styles.skeletonList}>
            <Skeleton variant="text" width="40%" />
            <Skeleton height="3rem" variant="rect" width="100%" />
          </div>
        )}

        {stats.isError && (
          <AuthErrorBanner
            error={stats.error}
            onRetry={() => {
              void stats.refetch();
            }}
            title="Could not load gateway stats"
          />
        )}

        {stats.isSuccess && stats.data.n === 0 && (
          <EmptyState
            action={
              <Button
                loading={replay.isPending}
                onClick={() => {
                  replay.mutate({ n: 50 });
                }}
                variant="primary"
              >
                Replay 50 requests
              </Button>
            }
            description="No gateway traffic has been logged yet. Replay simulated requests or send a prompt on /ask."
            icon="⚡"
            title="No traffic yet"
          />
        )}

        {stats.isSuccess && isPopulatedStats(stats.data) && (
          <div className={styles.metaRow}>
            <Badge tone="success">{stats.data.n} requests</Badge>
            <Badge tone="cache">{Math.round(stats.data.hit_rate * 100)}% cache hit</Badge>
            <Badge tone="small">{Math.round(stats.data.savings * 100)}% cheaper</Badge>
            <span className={styles.mono}>
              p50 {Math.round(stats.data.p50)} ms / p95 {Math.round(stats.data.p95)} ms
            </span>
          </div>
        )}

        <div className={styles.metaRow}>
          <Button
            loading={replay.isPending}
            onClick={() => {
              replay.mutate({ n: 50 });
            }}
            variant="ghost"
          >
            Replay 50
          </Button>
          <Button
            loading={reset.isPending}
            onClick={() => {
              reset.mutate({ guard: true });
            }}
            variant="ghost"
          >
            Reset gateway
          </Button>
        </div>

        {replay.isError && (
          <AuthErrorBanner error={replay.error} title="Replay requires admin token" />
        )}
        {reset.isError && (
          <AuthErrorBanner error={reset.error} title="Reset requires admin token" />
        )}
      </GlassCard>
    </section>
  );
}
