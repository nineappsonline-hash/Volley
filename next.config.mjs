// Non-secret diagnostics for the Supabase migration: print only format classes.
// Never log environment variable values or hashes.
const serviceKeyFormat = (value) => !value ? "missing" : value.startsWith("sb_secret_") ? "modern_secret" : value.split(".").length === 3 ? "jwt" : "invalid_shape";
console.info("[playza-build] service-role key format:", serviceKeyFormat(process.env.SUPABASE_SERVICE_ROLE_KEY));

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
