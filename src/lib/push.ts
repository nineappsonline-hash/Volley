"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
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
export function usePushNotifications() {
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
          const registered = !!state.token && state.permission === "granted" && await registerNativePush(state);
          if (!cancelled) setSubscribed(registered);
          return;
        }
        const reg = await navigator.serviceWorker.register("/sw.js");
        regRef.current = reg;
        const sub = await reg.pushManager.getSubscription();
        if (!cancelled) setSubscribed(!!sub);
      } catch {
        /* ignore */
      } finally {
        if (!cancelled) setSessionChecked(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [supported, native]);

  const subscribe = useCallback(async () => {
    if (!supported || (!native && !VAPID_PUBLIC_KEY)) return false;
    setBusy(true);
    try {
      if (native) {
        const state = await nativePushRequest("subscribe");
        setPermission(state.supported ? state.permission : "unsupported");
        const ok = state.permission === "granted" && await registerNativePush(state);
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
      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: (await urlBase64ToUint8Array(
          VAPID_PUBLIC_KEY
        )) as unknown as BufferSource,
      });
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
  }, [supported, native]);

  const unsubscribe = useCallback(async () => {
    if (!supported) return;
    setBusy(true);
    try {
      if (native) {
        const state = await nativePushRequest("status");
        // Invalidate the actual token before updating UI.
        await nativePushRequest("unsubscribe");
        if (state.token) await createClient().rpc("remove_mobile_push_token", { p_token: state.token });
        setSubscribed(false);
        return;
      }
      const reg =
        regRef.current ?? (await navigator.serviceWorker.getRegistration("/sw.js"));
      if (reg) {
        const sub = await reg.pushManager.getSubscription();
        if (sub) {
          const endpoint = sub.endpoint;
          await sub.unsubscribe();
          const supabase = createClient();
          await supabase.rpc("remove_push_subscription", { p_endpoint: endpoint });
        }
      }
      setSubscribed(false);
    } catch (e) {
      console.error("push unsubscribe failed", e);
    } finally {
      setBusy(false);
    }
  }, [supported, native]);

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
