/**
 * Playza Cloudflare staging worker.
 * Intentionally read-only. This is NOT a production replacement for Supabase.
 * Personal data, payments, write operations and private R2 objects are not exposed.
 */
export default {
  async fetch(request, env) {
    const headers = {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer"
    };
    const respond = (body, status = 200) =>
      new Response(JSON.stringify(body), { status, headers });
    const url = new URL(request.url);
    if (request.method !== "GET" && request.method !== "HEAD")
      return respond({ error: "Method not allowed" }, 405);
    if (url.pathname === "/health") {
      try {
        const check = await env.PLAYZA_DB.prepare("SELECT 1 AS ok").first();
        return respond({ service: "playza-migration-staging", status: check?.ok === 1 ? "ready" : "unavailable", database: check?.ok === 1 ? "connected" : "unavailable" }, check?.ok === 1 ? 200 : 503);
      } catch {
        return respond({ service: "playza-migration-staging", status: "unavailable" }, 503);
      }
    }
    if (url.pathname === "/v1/sports") {
      try {
        const result = await env.PLAYZA_DB.prepare("SELECT DISTINCT name FROM sports WHERE name IS NOT NULL ORDER BY name ASC LIMIT 100").all();
        return respond({ sports: (result.results || []).map(s => s.name) });
      } catch {
        return respond({ error: "Sports unavailable" }, 503);
      }
    }
    return respond({ error: "Not found" }, 404);
  }
};
