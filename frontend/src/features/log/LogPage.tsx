import { AuthErrorBanner, Badge, EmptyState, GlassCard, Skeleton } from "../../components";
import { useLog } from "../../lib/queries";
import styles from "../RoutePlaceholder.module.css";

export function LogPage() {
  const log = useLog();

  return (
    <section aria-labelledby="log-title" className={styles.stack}>
      <GlassCard className={styles.stack}>
        <div className={styles.metaRow}>
          <Badge tone="large">Route: /log</Badge>
          <h2 className={styles.heading} id="log-title">
            Request Log
          </h2>
        </div>
        <p className={styles.lead}>
          Placeholder route connected to <code>GET /api/log</code> (last 25 entries, newest first).
        </p>

        {log.isPending && (
          <div aria-busy="true" className={styles.skeletonList}>
            <Skeleton height="2.25rem" variant="rect" />
            <Skeleton height="2.25rem" variant="rect" />
          </div>
        )}

        {log.isError && (
          <AuthErrorBanner
            error={log.error}
            onRetry={() => {
              void log.refetch();
            }}
            title="Could not load request log"
          />
        )}

        {log.isSuccess && log.data.length === 0 && (
          <EmptyState
            description="No request entries recorded yet. Send a question on /ask or replay traffic on /."
            icon="☰"
            title="Request log is empty"
          />
        )}

        {log.isSuccess && log.data.length > 0 && (
          <div className={styles.stack}>
            <span className={styles.mono}>Loaded {log.data.length} recent log entries.</span>
            {log.data.slice(0, 3).map((entry) => (
              <div className={styles.metaRow} key={entry.response_id}>
                <Badge tone={entry.cache_hit ? "cache" : "small"}>{entry.model}</Badge>
                <span className={styles.lead}>{entry.question}</span>
              </div>
            ))}
          </div>
        )}
      </GlassCard>
    </section>
  );
}
