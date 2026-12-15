import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { ErrorBoundary } from "@hermes365/ui";
import App from "./App.js";

const rootElement = document.getElementById("root");
if (!rootElement) throw new Error("Missing #root element");
createRoot(rootElement).render(
  <StrictMode>
    <ErrorBoundary label="Hermes 365">
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
