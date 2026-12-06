import { Link } from "react-router-dom";
import styles from "./PlaceholderPage.module.css";

export function PlaceholderPage() {
  return (
    <main className={styles.container}>
      <section className={styles.card}>
        <h1 className={styles.heading}>Hello</h1>
        <p className={styles.subtitle}>LLM Gateway React dashboard scaffold is ready.</p>
        <Link className={styles.link} to="/design">
          View design tokens →
        </Link>
      </section>
    </main>
  );
}
