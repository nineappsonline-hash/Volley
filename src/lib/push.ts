"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { useCloudflareApplication,applicationRequest } from "@/lib/cloudflare/application-client";
import { hasNativePush, nativePushRequest, registerNativePush } from "@/lib/native-push";

const VAPID_PUBLIC_KEY = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ?? "";

/** Fired from natural in-app moments (e.g. after joining a game) to ask the
 * user to enable phone push notifications. */
export const PUSH_PROMPT_EVENT = "playza:prompt-push";

export function requestPushPrompt() {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(PUSH_PROMPT_EVENT));
}

async function urlBase64ToUint8Array(base64String: string): Promise<Uint8Array> {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

/**
 * Registers the push service worker and (optionally) subscribes the current
 * device, storing the subscription via the upsert_push_subscription RPC.
 * Returns helpers so the UI can toggle push on/off.
 */
async function webPushRegistration(sub:PushSubscription,action:"register"|"remove"|"status"){
  const json=sub.toJSON();
  return applicationRequest<{registered:boolean;deliveryConfigured:boolean}>('/api/cloudflare/account/push-registration',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({kind:'web',action,endpoint:json.endpoint,p256dh:json.keys?.p256dh,auth:json.keys?.auth})});
}
export async function syncCloudflareWebPush(){
  if(!('serviceWorker' in navigator)||!('PushManager' in window)||!('Notification' in window)||Notification.permission!=='granted')return;
  const reg=await navigator.serviceWorker.getRegistration('/sw.js'),sub=await reg?.pushManager.getSubscription();
  if(sub)await webPushRegistration(sub,'register');
}
export function usePushNotifications() {
  const cloudflare=useCloudflareApplication();
  const [native] = useState(hasNativePush);
  const [supported, setSupported] = useState(
    () =>
      hasNativePush() || (
        typeof window !== "undefined" &&
        "serviceWorker" in navigator &&
        "PushManager" in window
      )
  );
  const [permission, setPermission] = useState<NotificationPermission | "unsupported">(
    typeof window !== "undefined" && "Notification" in window
      ? Notification.permission
      : "unsupported"
  );
  const [subscribed, setSubscribed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sessionChecked, setSessionChecked] = useState(false);

  const regRef = useRef<ServiceWorkerRegistration | null>(null);

  useEffect(() => {
    if (!supported) return;
    let cancelled = false;
    (async () => {
      try {
        if (native) {
          const state = await nativePushRequest("status");
          if (!cancelled) {
            setSupported(state.supported);
            setPermission(state.supported ? state.permission : "unsupported");
          }
          const registered = !!state.token && state.permission === "granted" && await registerNativePush(state,cloudflare);
          if (!cancelled) setSubscribed(registered);
          return;
        }
        const reg = await navigator.serviceWorker.register("/sw.js");
        regRef.current = reg;
        const sub = await reg.pushManager.getSubscription();
        const registered=sub&&cloudflare?await webPushRegistration(sub,"register"):null;
        if (!cancelled) setSubscribed(cloudflare?!!registered?.registered&&registered.deliveryConfigured:!!sub);
      } catch {
        /* ignore */
      } finally {
        if (!cancelled) setSessionChecked(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [supported, native, cloudflare]);

  const subscribe = useCallback(async () => {
    if (!supported || (!native && !VAPID_PUBLIC_KEY)) return false;
    setBusy(true);
    try {
      if (native) {
        const state = await nativePushRequest("subscribe");
        setPermission(state.supported ? state.permission : "unsupported");
        const ok = state.permission === "granted" && await registerNativePush(state,cloudflare);
        setSubscribed(ok);
        return ok;
      }
      if ("Notification" in window && Notification.permission !== "granted") {
        const p = await Notification.requestPermission();
        setPermission(p);
        if (p !== "granted") return false;
      }
      const reg =
        regRef.current ?? (await navigator.serviceWorker.register("/sw.js"));
      regRef.current = reg;
      const sub = await reg.pushManager.getSubscription()??await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: (await urlBase64ToUint8Array(
          VAPID_PUBLIC_KEY
        )) as unknown as BufferSource,
      });
      if(cloudflare){const result=await webPushRegistration(sub,"register");const ok=result.registered&&result.deliveryConfigured;setSubscribed(ok);return ok;}
      const json = sub.toJSON();
      const supabase = createClient();
      const { error } = await supabase.rpc("upsert_push_subscription", {
        p_endpoint: json.endpoint ?? "",
        p_p256dh: json.keys?.p256dh ?? "",
        p_auth: json.keys?.auth ?? "",
      });
      if (error) throw error;
      setSubscribed(true);
      return true;
    } catch (e) {
      console.error("push subscribe failed", e);
      return false;
    } finally {
      setBusy(false);
    }
  }, [supported, native, cloudflare]);

  const unsubscribe = useCallback(async () => {
    if (!supported) return;
    setBusy(true);
    try {
      if (native) {
        const state = await nativePushRequest("status");
        // Invalidate the actual token before updating UI.
        await nativePushRequest("unsubscribe");
        if(state.token){if(cloudflare)await applicationRequest("/api/cloudflare/account/push-registration",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({action:"remove",kind:"mobile",token:state.token,firebaseProject:state.firebaseProject})});else await createClient().rpc("remove_mobile_push_token", { p_token: state.token });}
        setSubscribed(false);
        return;
      }
      const reg =
        regRef.current ?? (await navigator.serviceWorker.getRegistration("/sw.js"));
      if (reg) {
        const sub = await reg.pushManager.getSubscription();
        if (sub) {
          const endpoint = sub.endpoint;
          if(cloudflare)await webPushRegistration(sub,"remove");
          await sub.unsubscribe();
          if(!cloudflare){const supabase = createClient();await supabase.rpc("remove_push_subscription", { p_endpoint: endpoint });}
        }
      }
      setSubscribed(false);
    } catch (e) {
      console.error("push unsubscribe failed", e);
    } finally {
      setBusy(false);
    }
  }, [supported, native, cloudflare]);

  return {
    native,
    supported,
    permission,
    subscribed,
    busy,
    sessionChecked,
    subscribe,
    unsubscribe,
  };
}
