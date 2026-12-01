import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import { JWT } from "npm:google-auth-library@9.15.1";
import { mobileMessage } from "./message.ts";

// Deploy with --no-verify-jwt: authentication uses a dedicated Vault webhook
// secret, never an anon/publishable key or caller-supplied recipient/body.
const webhookSecret = Deno.env.get("MOBILE_PUSH_WEBHOOK_SECRET");
const serviceAccountJson = Deno.env.get("FCM_SERVICE_ACCOUNT_JSON");
const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
const serviceRole = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
let google: JWT | undefined;
let firebaseProject: string;

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });
  if (!webhookSecret || req.headers.get("x-playza-webhook-secret") !== webhookSecret) {
    return new Response("Unauthorized", { status: 401 });
  }
  if (!serviceAccountJson) return new Response("FCM is not configured", { status: 503 });
  let id: string;
  try {
    id = (await req.json()).notification_id;
    if (typeof id !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) throw new Error();
  } catch {
    return new Response("Invalid notification_id", { status: 400 });
  }
  try {
    const db = createClient(supabaseUrl, serviceRole);
    const { data: notification, error } = await db.from("notifications")
      .select("id, recipient_id, title, body, link, type").eq("id", id).maybeSingle();
    if (error) throw error;
    if (!notification) return new Response("Notification not found", { status: 404 });
    const { data: allowed, error: preferenceError } = await db.rpc("push_allowed", { p_user: notification.recipient_id });
    if (preferenceError) throw preferenceError;
    if (!allowed) return Response.json({ sent: 0, skipped: "preferences" });
    const { data: tokens, error: tokenError } = await db.from("mobile_push_tokens")
      .select("token").eq("user_id", notification.recipient_id);
    if (tokenError) throw tokenError;
    if (!tokens?.length) return Response.json({ sent: 0 });
    if (!google) {
      const account = JSON.parse(serviceAccountJson);
      firebaseProject = account.project_id;
      google = new JWT({ email: account.client_email, key: account.private_key,
        scopes: ["https://www.googleapis.com/auth/firebase.messaging"] });
    }
    const { token: accessToken } = await google.getAccessToken();
    if (!accessToken) throw new Error("Missing Google access token");
    let sent = 0;
    let failed = 0;
    // Bound concurrency so one account with many devices cannot flood FCM.
    for (let offset = 0; offset < tokens.length; offset += 10) {
      await Promise.all(tokens.slice(offset, offset + 10).map(async ({ token }) => {
        const response = await fetch(`https://fcm.googleapis.com/v1/projects/${encodeURIComponent(firebaseProject)}/messages:send`, {
          method: "POST",
          headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
          body: JSON.stringify({ message: mobileMessage(token, notification) }),
        });
        if (response.ok) { sent++; return; }
        const result = await response.json();
        const unregistered = result.error?.details?.some((detail: { errorCode?: string }) => detail.errorCode === "UNREGISTERED");
        if (unregistered) {
          const { error: deleteError } = await db.from("mobile_push_tokens").delete().eq("token", token);
          if (deleteError) throw deleteError;
        } else {
          failed++;
          // Do not log tokens, message contents or service-account credentials.
          console.error("FCM delivery failed", response.status, result.error?.status);
        }
      }));
    }
    return Response.json({ sent, failed }, { status: failed ? 502 : 200 });
  } catch (error) {
    console.error("Mobile push dispatch failed", error instanceof Error ? error.name : "error");
    return new Response("Mobile push dispatch failed", { status: 500 });
  }
});
