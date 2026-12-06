import styles from "./PlaceholderPage.module.css";

export function PlaceholderPage() {
  return (
    <main className={styles.container}>
      <section className={styles.card}>
        <h1 className={styles.heading}>Hello</h1>
        <p className={styles.subtitle}>LLM Gateway React dashboard scaffold is ready.</p>
      </section>
    </main>
  );
}
