import { type FormEvent, useState } from "react";
import { AuthErrorBanner, Badge, Button, GlassCard } from "../../components";
import { useAsk } from "../../lib/queries";
import styles from "../RoutePlaceholder.module.css";

export function AskPage() {
  const [question, setQuestion] = useState("");
  const ask = useAsk();

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = question.trim();
    if (!trimmed) return;
    ask.mutate({ question: trimmed });
  };

  return (
    <section aria-labelledby="ask-title" className={styles.stack}>
      <GlassCard className={styles.stack}>
        <div className={styles.metaRow}>
          <Badge tone="small">Route: /ask</Badge>
          <h2 className={styles.heading} id="ask-title">
            Ask
          </h2>
        </div>
        <p className={styles.lead}>
          Placeholder route connected to <code>POST /api/ask</code>.
        </p>

        <form className={styles.form} onSubmit={handleSubmit}>
          <input
            aria-label="Prompt question"
            className={styles.input}
            onChange={(e) => {
              setQuestion(e.target.value);
            }}
            placeholder="Ask a gateway question..."
            value={question}
          />
          <Button loading={ask.isPending} type="submit" variant="primary">
            Send
          </Button>
        </form>

        {ask.isError && <AuthErrorBanner error={ask.error} title="Ask request failed" />}

        {ask.isSuccess && (
          <GlassCard tint="teal">
            <div className={styles.metaRow}>
              <Badge tone={ask.data.cache_hit ? "cache" : "small"}>{ask.data.model}</Badge>
              <span className={styles.mono}>
                {Math.round(ask.data.latency_ms)} ms · ${ask.data.cost_usd.toFixed(5)}
              </span>
            </div>
            <p className={styles.lead}>{ask.data.answer ?? ask.data.error ?? "No answer"}</p>
          </GlassCard>
        )}
      </GlassCard>
    </section>
  );
}
