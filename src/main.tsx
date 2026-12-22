// Must run before the Supabase client reads (and clears) the auth link in the URL.
import "./lib/auth-recovery";
import { createRoot } from "react-dom/client";
import { HelmetProvider } from "react-helmet-async";
import App from "./App.tsx";
import "./fonts";
import "./index.css";

// A tab opened before a deploy still points at the previous build's code
// files, which no longer exist (the PDF tools and each page load on demand).
// Reload once to pick up the new build instead of failing; the session flag
// stops a reload loop if the file is genuinely missing.
window.addEventListener("vite:preloadError", (event) => {
  try {
    if (sessionStorage.getItem("clientra-chunk-reload")) return;
    sessionStorage.setItem("clientra-chunk-reload", "1");
  } catch {
    return;
  }
  event.preventDefault();
  window.location.reload();
});

createRoot(document.getElementById("root")!).render(
  <HelmetProvider>
    <App />
  </HelmetProvider>
);
