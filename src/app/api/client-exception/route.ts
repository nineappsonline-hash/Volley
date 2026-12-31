import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const permittedNames = new Set(["Error", "TypeError", "ReferenceError", "SyntaxError", "RangeError", "ChunkLoadError", "NotFoundError", "AbortError", "Unknown"]);
function safeName(value: unknown): string {
  const s = typeof value === "string" ? value : "";
  return permittedNames.has(s) ? s : "Unknown";
}
function safeCategory(value: unknown): string {
  const s = typeof value === "string" ? value : "";
  return ["game-payment", "game-render", "game-chunk", "game-unhandled"].includes(s) ? s : "game-render";
}
function safeMessage(value: unknown): string {
  // Keep only non-personal error signature; strip emails, URL paths and tokens.
  if (typeof value !== "string") return "";
  return value.slice(0, 200).replace(/https?:\/\/\S+/gi, "[url]").replace(/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/g, "[email]")
    .replace(/(?:Bearer\s+)?eyJ[A-Za-z0-9._-]+/g, "[token]")
    .replace(/[a-f0-9]{8}-[a-f0-9-]{27,}/gi, "[id]");
}
/** No cookies or payment data required; never log request headers/body. */
export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  if (!origin || !["https://playza.life", "https://www.playza.life"].includes(origin)) {
    return new NextResponse(null, { status: 403 });
  }
  const length = Number(request.headers.get("content-length") ?? "0");
  if (length > 1024) return new NextResponse(null, { status: 413 });
  try {
    const payload = await request.json() as Record<string, unknown>;
    console.error("[playza-client-exception]", {
      category: safeCategory(payload.category),
      name: safeName(payload.name),
      message: safeMessage(payload.message),
      // No user IDs, receipts, paths, query strings, payment details or stack traces.
    });
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ ok: false }, { status: 400 });
  }
}
