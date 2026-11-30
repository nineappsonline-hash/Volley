// Non-secret diagnostics for the Supabase migration: print only format classes.
// Never log environment variable values or hashes.
const serviceKeyFormat = (value) => !value ? "missing" : value.startsWith("sb_secret_") ? "modern_secret" : value.split(".").length === 3 ? "jwt" : "invalid_shape";
const _roleKey = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";
const _keyParts = _roleKey.split(".");
let _claimStatus = "unreadable";
try {
  const claims = JSON.parse(Buffer.from(_keyParts[1], "base64url").toString("utf8"));
  _claimStatus = claims.ref === "hunnsvaodzptrvvdnrva" && claims.role === "service_role" ? "target_service_role" : "unexpected_claims";
} catch {}
console.info("[playza-build] service-role shape", {
  kind: serviceKeyFormat(_roleKey),
  parts: _keyParts.map((part) => part.length),
  claimStatus: _claimStatus,
  includesWhitespace: /\\s/.test(_roleKey),
});

if (process.env.VERCEL_ENV === "production" && _roleKey) {
  // Read-only connectivity check against our own Supabase. No credentials,
  // response contents, rows or token fingerprints are printed.
  try {
    const res = await fetch(
      "https://hunnsvaodzptrvvdnrva.supabase.co/rest/v1/profiles?select=id&limit=1",
      {
        headers: { apikey: _roleKey, authorization: `Bearer ${_roleKey}` },
        signal: AbortSignal.timeout(10000),
        cache: "no-store",
      }
    );
    console.info("[playza-build] service-role read-only probe", {
      status: res.status,
      errorCode: res.headers.get("sb-error-code") ?? null,
    });
  } catch (error) {
    console.warn("[playza-build] service-role probe unreachable", {
      category: error instanceof Error ? error.name : "unknown",
    });
  }
}

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  images: {
    remotePatterns: [{ protocol: "https", hostname: "jqysnlkykznwdonicwsm.supabase.co", pathname: "/storage/v1/object/public/**" }],
  },
  async redirects() {
    return [
      {
        source: "/:path*",
        has: [{ type: "host", value: "playza.nineapps.online" }],
        destination: "https://playza.life/:path*",
        permanent: true,
      },
      {
        source: "/:path*",
        has: [{ type: "host", value: "www.playza.life" }],
        destination: "https://playza.life/:path*",
        permanent: true,
      },
      ...["football", "basketball", "padel", "swimming"].map(sport => ({
        source: `/solutions/${sport}`,
        destination: "/solutions",
        permanent: true,
      })),
    ];
  },
};

export default nextConfig;
