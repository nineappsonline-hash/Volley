"use client";

export type NativePushState = {
  supported: boolean;
  permission: NotificationPermission;
  token?: string;
  platform?: "android" | "ios";
  firebaseProject?: string;
};

declare global {
  interface Window {
    PlayzaPush?: { postMessage: (message: string) => void };
  }
}

export function hasNativePush() {
  return typeof window !== "undefined" && !!window.PlayzaPush;
}

export function nativePushRequest(action: "status" | "subscribe" | "unsubscribe" | "logout") {
  return new Promise<NativePushState>((resolve, reject) => {
    const bridge = window.PlayzaPush;
    if (!bridge) return reject(new Error("Native push unavailable"));
    const id = crypto.randomUUID();
    const finish = () => {
      window.clearTimeout(timeout);
      window.removeEventListener("playza:native-push-result", onResult);
    };
    const onResult = (event: Event) => {
      const result = (event as CustomEvent).detail;
      if (result?.id !== id) return;
      finish();
      if (result.error) reject(new Error(result.error));
      else resolve(result as NativePushState);
    };
    const timeout = window.setTimeout(() => {
      finish();
      reject(new Error("Native push request timed out"));
    }, 30_000);
    window.addEventListener("playza:native-push-result", onResult);
    bridge.postMessage(JSON.stringify({ id, action }));
  });
}

export async function registerNativePush(state: NativePushState,cloudflare=false) {
  if (!state.token || !state.platform) return false;
  if(cloudflare){const {applicationRequest}=await import("@/lib/cloudflare/application-client");const result=await applicationRequest<{registered:boolean;deliveryConfigured:boolean}>("/api/cloudflare/account/push-registration",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({action:"register",kind:"mobile",token:state.token,platform:state.platform,firebaseProject:state.firebaseProject})});return result.registered&&result.deliveryConfigured;}
  const { createClient } = await import("@/lib/supabase/client");
  const { error } = await createClient().rpc("upsert_mobile_push_token", {
    p_token: state.token,
    p_platform: state.platform,
  });
  if (error) throw error;
  return true;
}

export async function detachNativePush(cloudflare=false) {
  if (!hasNativePush()) return;
  try {
    const state = await nativePushRequest("status");
    if (state.token) {
      if(cloudflare){const {applicationRequest}=await import("@/lib/cloudflare/application-client");await applicationRequest("/api/cloudflare/account/push-registration",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({action:"remove",kind:"mobile",token:state.token,firebaseProject:state.firebaseProject})});}
      else {const { createClient } = await import("@/lib/supabase/client");
      const { error } = await createClient().rpc("remove_mobile_push_token", { p_token: state.token });
      if (error) throw error;}
    }
  } finally {
    // Also invalidate at FCM; retain the user's notification opt-in for login.
    await nativePushRequest("logout");
  }
}
