import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import './styles/tokens.css'
import './styles/fonts.css'
import './styles/form-fonts.generated.css'
import './styles/base.css'
import './styles/primitives.css'
import './styles/legacy-aliases.css'
import './styles/public-form-freeze.css'
import App from './App.tsx'
import './styles/public-form-polish.css'
import './styles/public-form-themed.css'
import './styles/respondent-prompt.css'
import { initMonitoring } from './lib/monitoring'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

void initMonitoring()

// Register service worker for PWA
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker
      .register("/sw.js")
      .then((registration) => {
        // Check for updates periodically
        setInterval(() => registration.update(), 60 * 60 * 1000);

        registration.addEventListener("updatefound", () => {
          const newWorker = registration.installing;
          if (newWorker) {
            newWorker.addEventListener("statechange", () => {
              if (
                newWorker.state === "installed" &&
                navigator.serviceWorker.controller
              ) {
                // New version available — could show update prompt
                console.log("[SW] New version available.");
              }
            });
          }
        });
      })
      .catch((error) => {
        console.error("[SW] Registration failed:", error);
      });
  });
}
