/**
 * Loads Google Identity Services once and shares the script tag with the login
 * page (same element id). The global `window.google` type is declared in
 * LoginPage.tsx.
 */
type GoogleAccounts = NonNullable<Window["google"]>;

let pending: Promise<GoogleAccounts> | null = null;

export function loadGoogleIdentity(): Promise<GoogleAccounts> {
  if (window.google) return Promise.resolve(window.google);
  if (pending) return pending;
  pending = new Promise<GoogleAccounts>((resolve, reject) => {
    let script = document.getElementById("google-gsi-script") as HTMLScriptElement | null;
    const done = () => {
      if (window.google) resolve(window.google);
      else {
        pending = null;
        reject(new Error("Google Identity Services did not initialise"));
      }
    };
    const failed = () => {
      pending = null;
      reject(new Error("Google Identity Services failed to load"));
    };
    if (!script) {
      script = document.createElement("script");
      script.id = "google-gsi-script";
      script.src = "https://accounts.google.com/gsi/client";
      script.async = true;
      script.onload = done;
      script.onerror = failed;
      document.head.appendChild(script);
    } else {
      script.addEventListener("load", done, { once: true });
      script.addEventListener("error", failed, { once: true });
    }
  });
  return pending;
}
