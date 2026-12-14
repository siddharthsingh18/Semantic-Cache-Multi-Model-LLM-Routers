import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { lazy, Suspense, useState } from "react";
import { BrowserRouter, Link, Route, Routes } from "react-router-dom";
import { AuroraBackground } from "../components/AuroraBackground";

const DevDesignPage = import.meta.env.DEV
  ? lazy(() => import("../features/design/DesignPage").then((m) => ({ default: m.DesignPage })))
  : null;

function HomePage() {
  return (
    <main style={{ padding: "2rem", maxWidth: "48rem", margin: "0 auto" }}>
      <h1 style={{ fontSize: "var(--font-size-3xl)" }}>Oriel Gateway</h1>
      <p style={{ marginTop: "var(--space-3)", color: "var(--color-text-muted)" }}>
        Semantic cache, slot guard, and cost-aware model router.
      </p>
      {import.meta.env.DEV && (
        <p style={{ marginTop: "var(--space-6)" }}>
          <Link
            style={{
              display: "inline-flex",
              alignItems: "center",
              minHeight: "var(--touch-min)",
              color: "var(--color-accent-teal)",
            }}
            to="/design"
          >
            Inspect Design Tokens →
          </Link>
        </p>
      )}
    </main>
  );
}

export function AppRoutes() {
  return (
    <Suspense fallback={null}>
      <Routes>
        <Route element={<HomePage />} path="/" />
        {DevDesignPage && <Route element={<DevDesignPage />} path="/design" />}
      </Routes>
    </Suspense>
  );
}

export function App() {
  const [queryClient] = useState(() => new QueryClient());

  return (
    <QueryClientProvider client={queryClient}>
      <AuroraBackground />
      <BrowserRouter
        future={{
          v7_startTransition: true,
          v7_relativeSplatPath: true,
        }}
      >
        <AppRoutes />
      </BrowserRouter>
    </QueryClientProvider>
  );
}
