"use client";

import { useEffect } from "react";
import { useCloudflareApplication,applicationRequest } from "@/lib/cloudflare/application-client";
import { syncCloudflareWebPush } from "@/lib/push";
import { createClient } from "@/lib/supabase/client";
import { hasNativePush, nativePushRequest, registerNativePush } from "@/lib/native-push";

/** Bind the device to the signed-in account, including refresh and account changes. */
export function NativePushSync() {
  const cloudflare=useCloudflareApplication();
  useEffect(() => {
    const native=hasNativePush();
    if(!native&&(!cloudflare||!("Notification" in window)||Notification.permission!=="granted"))return;
    let disposed = false;
    let queue = Promise.resolve();
    const sync = (signedIn: boolean) => {
      queue = queue.then(async () => {
        if (disposed) return;
        if (!signedIn) {
          // Invalidate the device's registration when the session ends.
          if(native)await nativePushRequest("logout");
          return;
        }
        if(!native){if(cloudflare)await syncCloudflareWebPush();return;}
        const state = await nativePushRequest("status");
        if (!disposed && state.permission === "granted") await registerNativePush(state,cloudflare);
      }).catch(() => { /* Retry on focus, reconnect, token refresh or next session. */ });
    };
    if(cloudflare){const refresh=()=>{void applicationRequest<{user:{id:string}|null}>("/api/cloudflare/migrated-auth").then(r=>sync(!!r.user)).catch(e=>{if(e.status===401||e.status===403)sync(false)});};const events=["focus","online","playza:native-token-refresh","playza:session-change"];events.forEach(e=>window.addEventListener(e,refresh));refresh();return()=>{disposed=true;events.forEach(e=>window.removeEventListener(e,refresh));};}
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
  }, [cloudflare]);
  return null;
}
