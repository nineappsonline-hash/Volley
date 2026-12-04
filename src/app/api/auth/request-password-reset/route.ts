import { NextResponse } from "next/server";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendEmail } from "@/lib/email";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.object({ email: z.string().trim().email().max(254) }).strict();
const headers = { "Cache-Control": "no-store" };
const success = () => NextResponse.json({ ok: true }, { headers });

/**
 * Controlled password recovery for Playza.
 * Avoid broken GoTrue email templates/redirects: generate a one-time recovery
 * token server-side and send the correct editor link via our verified Resend
 * sender. No user enumeration or tokens in API responses/logs.
 */
export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  if (origin && origin !== "https://playza.life")
    return NextResponse.json({ error: "Invalid origin" }, { status: 403, headers });

  const length = Number(request.headers.get("content-length") || "0");
  if (length > 2048)
    return NextResponse.json({ error: "Request too large" }, { status: 413, headers });

  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success)
    return NextResponse.json({ error: "Enter a valid email address" }, { status: 400, headers });

  const email = parsed.data.email.toLowerCase();
  try {
    const admin = createAdminClient();
    const pepper = process.env.CRON_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!pepper || !process.env.RESEND_API_KEY) {
      console.error("[password-recovery] Resend or server configuration unavailable");
      return NextResponse.json({ error: "Email service is temporarily unavailable" }, { status: 503, headers });
    }

    // No raw email addresses or client IPs in the recovery quota table.
    // On Cloudflare this header is set by the trusted edge.
    const ip = request.headers.get("cf-connecting-ip") || "unknown";
    const encoder = new TextEncoder();
    const key = await crypto.subtle.importKey("raw", encoder.encode(pepper),
      { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const digest = async (value: string) => {
      const signed = new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(value)));
      return Array.from(signed, b => b.toString(16).padStart(2, "0")).join("");
    };
    const emailKey = await digest(`password-reset:email:${email}`);
    const ipKey = await digest(`password-reset:ip:${ip}`);

    const { data: allowedIp, error: ipError } = await admin.rpc("claim_password_recovery_quota", {
      p_key_hash: ipKey, p_hourly_limit: 8,
    });
    const { data: allowedEmail, error: emailError } = await admin.rpc("claim_password_recovery_quota", {
      p_key_hash: emailKey, p_hourly_limit: 3,
    });
    if (ipError || emailError) {
      console.error("[password-recovery] rate limit backend unavailable");
      return NextResponse.json({ error: "Please try again later" }, { status: 503, headers });
    }
    if (!allowedIp || !allowedEmail) return success();

    // Only a trusted server can call the admin generateLink API.
    const { data, error } = await admin.auth.admin.generateLink({
      type: "recovery",
      email,
      options: { redirectTo: "https://playza.life/auth/update-password" },
    });
    if (error || !data?.properties?.hashed_token) {
      // Also covers unknown addresses: do not disclose account existence.
      if (error) console.info("[password-recovery] no usable link", { code: error.code ?? "unavailable" });
      return success();
    }

    // Link is verified only when the user explicitly opens the password
    // editor, not when a mail scanner checks the email URL.
    const url = new URL("https://playza.life/auth/update-password");
    url.searchParams.set("token_hash", data.properties.hashed_token);
    url.searchParams.set("type", "recovery");

    const html = `<!doctype html><html lang="en"><head><meta charset="UTF-8"></head>
<body style="margin:0;padding:24px 12px;background:#f6f2fa;font-family:Arial,Helvetica,sans-serif;">
<table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;max-width:520px;margin:0 auto;border-radius:18px;overflow:hidden;background:#fff;border:1px solid #e9e1ef">
<tr><td style="background:#35146e;color:white;padding:22px 28px;font-weight:800;font-size:26px">Playza <span style="color:#d3ff22">●</span></td></tr>
<tr><td style="padding:30px 28px;color:#25143c">
<h1 style="margin:0 0 14px;font-size:23px;line-height:1.2">Reset your password</h1>
<p style="font-size:15px;line-height:1.65;margin:0 0 22px">We received a request to reset your Playza password. Click the button below to choose a new password.</p>
<a href="${url.toString().replace(/&/g, "&amp;")}" style="display:inline-block;background:#d3ff22;color:#25143c;font-size:15px;font-weight:800;padding:15px 23px;text-decoration:none;border-radius:12px">Set new password</a>
<p style="font-size:13px;line-height:1.6;color:#776b84;margin:24px 0 0">Didn't request this? You can safely ignore this email. Never share your reset link with anyone.</p>
</td></tr></table></body></html>`;

    const result = await sendEmail({
      to: email, subject: "Reset your Playza password", html,
      text: `Reset your Playza password: ${url.toString()}\n\nIf you didn't request this, ignore this email.`,
    });
    if (!result.ok) throw new Error("Email transport unavailable");
    return success();
  } catch (error) {
    console.error("[password-recovery] request failed", { reason: error instanceof Error ? error.name : "unknown" });
    return NextResponse.json({ error: "Password recovery service is temporarily unavailable" }, { status: 503, headers });
  }
}
