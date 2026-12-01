"use client";

import { useEffect } from "react";
import { createClient } from "@/lib/supabase/client";
import { hasNativePush, nativePushRequest, registerNativePush } from "@/lib/native-push";

/** Bind the device to the signed-in account, including refresh and account changes. */
export function NativePushSync() {
  useEffect(() => {
    if (!hasNativePush()) return;
    let disposed = false;
    let queue = Promise.resolve();
    const sync = (signedIn: boolean) => {
      queue = queue.then(async () => {
        if (disposed) return;
        if (!signedIn) {
          // Invalidate the device's registration when the session ends.
          await nativePushRequest("logout");
          return;
        }
        const state = await nativePushRequest("status");
        if (!disposed && state.permission === "granted") await registerNativePush(state);
      }).catch(() => { /* Retry on focus, reconnect, token refresh or next session. */ });
    };
    const client = createClient();
    const refresh = () => { void client.auth.getSession().then(({ data }) => sync(!!data.session)); };
    const { data } = client.auth.onAuthStateChange((_event, session) => {
      // Do not await another Supabase call inside the auth callback.
      window.setTimeout(() => sync(!!session), 0);
    });
    const events = ["focus", "online", "playza:native-token-refresh"];
    events.forEach(event => window.addEventListener(event, refresh));
    refresh();
    return () => {
      disposed = true;
      data.subscription.unsubscribe();
      events.forEach(event => window.removeEventListener(event, refresh));
    };
  }, []);
  return null;
}
