import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";
import { BrowserRouter, Route, Routes } from "react-router-dom";
import { PlaceholderPage } from "../features/placeholder/PlaceholderPage";
import { createQueryClient } from "../lib/queryClient";

interface AppProps {
  queryClient?: QueryClient;
}

export function AppRoutes() {
  return (
    <Routes>
      <Route path="/" element={<PlaceholderPage />} />
    </Routes>
  );
}

export function App({ queryClient }: AppProps) {
  const [defaultClient] = useState(createQueryClient);

  return (
    <QueryClientProvider client={queryClient ?? defaultClient}>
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
