import { useEffect, useRef } from "react";
import { TURNSTILE_SITE_KEY } from "../lib/turnstile";

type TurnstileApi = {
  render: (
    el: HTMLElement,
    options: {
      sitekey: string;
      theme: "light";
      appearance: "interaction-only";
      callback: (token: string) => void;
      "expired-callback": () => void;
      "error-callback": () => void;
    },
  ) => string;
  reset: (widgetId?: string) => void;
  remove: (widgetId?: string) => void;
};

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

const SCRIPT_SRC = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
let scriptPromise: Promise<void> | null = null;

function loadTurnstileScript(): Promise<void> {
  if (window.turnstile) return Promise.resolve();
  if (!scriptPromise) {
    scriptPromise = new Promise<void>((resolve, reject) => {
      const script = document.createElement("script");
      script.src = SCRIPT_SRC;
      script.async = true;
      script.defer = true;
      script.onload = () => resolve();
      script.onerror = () => {
        scriptPromise = null;
        reject(new Error("Turnstile failed to load"));
      };
      document.head.appendChild(script);
    });
  }
  return scriptPromise;
}

type Props = {
  onToken: (token: string | null) => void;
  /** Receives a function that asks Turnstile for a fresh token (or null on unmount). */
  onReady?: (reset: (() => void) | null) => void;
  /** Changing this value resets the widget. */
  resetKey?: number;
};

/** Renders nothing unless VITE_TURNSTILE_SITE_KEY is set. Light theme only. */
export default function TurnstileWidget({ onToken, onReady, resetKey = 0 }: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const widgetIdRef = useRef<string | null>(null);
  const onTokenRef = useRef(onToken);
  const onReadyRef = useRef(onReady);
  useEffect(() => {
    onTokenRef.current = onToken;
    onReadyRef.current = onReady;
  });

  useEffect(() => {
    const siteKey = TURNSTILE_SITE_KEY;
    if (!siteKey) return;
    let cancelled = false;
    loadTurnstileScript()
      .then(() => {
        if (cancelled || !hostRef.current || !window.turnstile) return;
        const api = window.turnstile;
        widgetIdRef.current = api.render(hostRef.current, {
          sitekey: siteKey,
          theme: "light",
          appearance: "interaction-only",
          callback: (token) => onTokenRef.current(token),
          "expired-callback": () => onTokenRef.current(null),
          "error-callback": () => onTokenRef.current(null),
        });
        onReadyRef.current?.(() => {
          if (widgetIdRef.current) api.reset(widgetIdRef.current);
        });
      })
      .catch(() => {
        // Script blocked or offline: the API fails open on a missing widget only
        // when it has no secret; otherwise the submit shows a friendly error.
      });
    return () => {
      cancelled = true;
      onReadyRef.current?.(null);
      if (widgetIdRef.current && window.turnstile) {
        window.turnstile.remove(widgetIdRef.current);
      }
      widgetIdRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (resetKey === 0) return;
    onTokenRef.current(null);
    if (widgetIdRef.current && window.turnstile) window.turnstile.reset(widgetIdRef.current);
  }, [resetKey]);

  if (!TURNSTILE_SITE_KEY) return null;
  return (
    <div className="turnstile-widget" data-testid="turnstile-widget">
      <div ref={hostRef} />
      <noscript>Please enable JavaScript to complete the human check.</noscript>
    </div>
  );
}
