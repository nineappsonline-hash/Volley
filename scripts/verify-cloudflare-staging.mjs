/**
 * Non-destructive Cloudflare migration smoke test.
 * Run: node scripts/verify-cloudflare-staging.mjs
 * Optionally: PLAYZA_STAGING_URL=https://... node scripts/verify-cloudflare-staging.mjs
 *
 * Staging endpoints intentionally expose no customer or payment data.
 */
const base = process.env.PLAYZA_STAGING_URL ??
  "https://playza-migration-staging.nineapps-playza.workers.dev";

async function check(path, method, expectedStatus, assertBody) {
  const response = await fetch(new URL(path, base), {
    method, redirect: "error", signal: AbortSignal.timeout(12000),
  });
  const body = await response.json();
  if (response.status !== expectedStatus) {
    throw new Error(`${method} ${path}: expected ${expectedStatus}, got ${response.status}`);
  }
  assertBody(body);
  console.log(`PASS ${method} ${path}: ${response.status}`);
}
await check("/health", "GET", 200, body => {
  if (body.service !== "playza-migration-staging" ||
      body.status !== "ready" || body.database !== "connected")
    throw new Error("Incorrect health response");
});
await check("/v1/sports", "GET", 200, body => {
  if (!Array.isArray(body.sports)) throw new Error("Expected sports array");
  if (body.sports.some(s => typeof s !== "string")) throw new Error("Unexpected sport record");
});
await check("/v1/sports", "POST", 405, body => {
  if (body.error !== "Method not allowed") throw new Error("Write path is not blocked");
});
await check("/profiles", "GET", 404, body => {
  if (body.error !== "Not found") throw new Error("Private endpoint must be unavailable");
});
for (const path of ["/_playza_auth_users", "/_playza_auth_identities", "/_playza_migration_audit", "/rest/v1/_playza_auth_users", "/auth/v1/token"]) {
  await check(path, "GET", 404, body => {
    if (body.error !== "Not found") throw new Error("Private migration archive must be unavailable");
  });
}
console.log("Cloudflare staging smoke tests complete. Production is untouched.");
