import { useEffect, useRef, useState } from "react";
import { useToast } from "../components/Toast";

export const OFFLINE_QUEUED_MESSAGE = "You're offline. Changes will sync when you're back online.";
export const BACK_ONLINE_MESSAGE = "Back online";

/**
 * Tracks the browser's online state from the window online/offline events and
 * announces each change with a toast. `onReconnect` runs when the connection
 * returns (the editor uses it to flush edits that autosave queued).
 */
export function useOnlineStatus(onReconnect?: () => void): boolean {
  const toast = useToast();
  const [online, setOnline] = useState(() => typeof navigator === "undefined" || navigator.onLine !== false);
  const reconnect = useRef(onReconnect);
  useEffect(() => {
    reconnect.current = onReconnect;
  });
  useEffect(() => {
    const goOffline = () => {
      setOnline(false);
      toast.show(OFFLINE_QUEUED_MESSAGE, "info");
    };
    const goOnline = () => {
      setOnline(true);
      toast.show(BACK_ONLINE_MESSAGE, "success");
      reconnect.current?.();
    };
    window.addEventListener("offline", goOffline);
    window.addEventListener("online", goOnline);
    return () => {
      window.removeEventListener("offline", goOffline);
      window.removeEventListener("online", goOnline);
    };
  }, [toast]);
  return online;
}
