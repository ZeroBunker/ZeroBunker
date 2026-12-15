import "@zerobunker/ui/styles.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { HashRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { applyInitialTheme, ThemeProvider } from "@zerobunker/ui";
import { initI18n } from "./i18n";
import { SessionProvider } from "./state/session";
import { App } from "./App";

applyInitialTheme();

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: 1, refetchOnWindowFocus: true, staleTime: 5_000 },
  },
});

// Browser-only visual review (vite dev outside Tauri): fixture backend. Never in builds.
const mock =
  import.meta.env.DEV && !("__TAURI_INTERNALS__" in window)
    ? import("./dev/mockBackend").then((m) => m.installMockBackend())
    : Promise.resolve();

void mock.then(initI18n).then(() => {
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <ThemeProvider>
        <QueryClientProvider client={queryClient}>
          <HashRouter>
            <SessionProvider>
              <App />
            </SessionProvider>
          </HashRouter>
        </QueryClientProvider>
      </ThemeProvider>
    </StrictMode>,
  );
});
