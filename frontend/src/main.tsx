import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app/App";
import { fetchConfig, fetchHealth, fetchStats } from "./lib/api";
import { queryKeys } from "./lib/queries";
import { createQueryClient } from "./lib/queryClient";
import "./styles/fonts";
import "./styles/tokens.css";
import "./styles/global.css";

const rootEl = document.getElementById("root");
if (rootEl) {
  const queryClient = createQueryClient();
  void queryClient.prefetchQuery({
    queryKey: queryKeys.health,
    queryFn: ({ signal }) => fetchHealth(signal),
    staleTime: 5_000,
  });
  void queryClient.prefetchQuery({
    queryKey: queryKeys.stats,
    queryFn: ({ signal }) => fetchStats(signal),
    staleTime: 1_500,
  });
  void queryClient.prefetchQuery({
    queryKey: queryKeys.config,
    queryFn: ({ signal }) => fetchConfig(signal),
    staleTime: 60_000,
  });

  createRoot(rootEl).render(
    <StrictMode>
      <App queryClient={queryClient} />
    </StrictMode>,
  );
}
