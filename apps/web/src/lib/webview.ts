/**
 * In-app browsers (Instagram, Facebook, Line, WeChat, Snapchat, Android WebView)
 * are refused by Google OAuth (`disallowed_useragent`), so the prompt leads with
 * email sign-up there and explains why Google is missing.
 */
const WEBVIEW_PATTERN = /(FBAN|FBAV|FB_IAB|Instagram|Line\/|MicroMessenger|Snapchat|; wv\))/i;

export function isInAppWebview(userAgent: string = typeof navigator === "undefined" ? "" : navigator.userAgent): boolean {
  return WEBVIEW_PATTERN.test(userAgent);
}

export const WEBVIEW_GOOGLE_NOTE =
  "Google sign-in is not available in this in-app browser. Open this page in Chrome or Safari to use Google.";
