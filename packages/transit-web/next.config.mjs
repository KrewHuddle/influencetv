// gettransittv.com. The browser calls /api/... on this site and Next passes
// it to the Influence TV API, so sign-in cookies belong to this site.
const API_ORIGIN = process.env.API_ORIGIN || "https://app.influencetvnetwork.com";

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // Legal pages live on Influence TV (same account), so these short links point there.
  async redirects() {
    return [
      { source: "/privacy", destination: "https://influencetvnetwork.com/privacy", permanent: false },
      { source: "/terms", destination: "https://influencetvnetwork.com/terms", permanent: false },
      { source: "/delete-account", destination: "https://influencetvnetwork.com/delete-account", permanent: false },
    ];
  },
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${API_ORIGIN}/api/:path*` }];
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Strict-Transport-Security", value: "max-age=31536000" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
        ],
      },
    ];
  },
};

export default nextConfig;
