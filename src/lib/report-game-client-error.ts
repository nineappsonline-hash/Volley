"use client";

/** Best-effort minimal diagnostic: never sends player, receipt, token or URL data. */
let lastSent = 0;
export function reportGameClientError(error: unknown, category: "game-payment" | "game-render" | "game-chunk" | "game-unhandled") {
  if (typeof window === "undefined") return;
  const now = Date.now();
  if (now - lastSent < 1500) return;
  lastSent = now;
  const candidate = error && typeof error === "object" ? error as { name?: unknown; message?: unknown } : {};
  const name = typeof candidate.name === "string" ? candidate.name : "Unknown";
  const message = typeof candidate.message === "string" ? candidate.message : "";
  try {
    void fetch("/api/client-exception", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ category, name, message: message.slice(0, 200) }),
      credentials: "omit",
      keepalive: true,
    }).catch(() => {});
  } catch { /* Diagnostics must never interfere with payment. */ }
}
