/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  async headers() {
    const common = [
      { key: "Strict-Transport-Security", value: "max-age=31536000" },
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    ];
    return [
      { source: "/:path*", headers: common },
      // Only the embed may be framed by other sites (middleware sets its rule).
      {
        source: "/((?!embed/).*)",
        headers: [
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "Content-Security-Policy", value: "frame-ancestors 'self'" },
        ],
      },
    ];
  },
  // Transit TV moved to its own app (gettransittv.com).
  async redirects() {
    return [
      { source: "/transit", destination: "https://gettransittv.com", permanent: false },
      { source: "/tv/transit", destination: "https://gettransittv.com", permanent: false },
    ];
  },
  transpilePackages: ["@apex/shared"],
  images: {
    remotePatterns: [
      { protocol: "https", hostname: "**.cloudfront.net" },
      { protocol: "https", hostname: "cdn.influencetvnetwork.com" },
    ],
  },
};

export default nextConfig;
