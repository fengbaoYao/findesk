import type { NextConfig } from "next";

const distDir = process.env.NODE_ENV === "development" ? ".next-dev" : ".next";

const nextConfig: NextConfig = {
  output: process.env.FB_STANDALONE === '1' ? 'standalone' : undefined,
  distDir,
  allowedDevOrigins: ["127.0.0.1"],
  reactStrictMode: true,
  async redirects() {
    return [
      { source: "/bot", destination: "/agent", permanent: false },
      { source: "/notebook", destination: "/v4/notebook/public", permanent: false },
      { source: "/v2/bot", destination: "/chat", permanent: false },
      { source: "/v3/bot", destination: "/chat", permanent: false },
      { source: "/v4/notebook", destination: "/chat", permanent: false },
      { source: "/work", destination: "/chat/desk", permanent: false },
      { source: "/desk", destination: "/chat/desk", permanent: false },
      { source: "/studio", destination: "/chat/studio", permanent: false },
      { source: "/v2/work", destination: "/chat/desk", permanent: false },
      { source: "/v3/work", destination: "/chat/desk", permanent: false },
    ];
  },
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
          {
            key: "Content-Security-Policy",
            value: [
              "default-src 'self'",
              "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
              "style-src 'self' 'unsafe-inline'",
              "img-src 'self' data: blob: https:",
              "font-src 'self' data:",
              "connect-src 'self' https://*.supabase.co https://*.trycloudflare.com https://fengbaoyao.github.io",
              "media-src 'self' blob:",
              "frame-src 'self'",
              "object-src 'none'",
              "base-uri 'self'",
              "form-action 'self'",
              "frame-ancestors 'none'",
            ].join("; "),
          },
        ],
      },
    ];
  },
  logging: {
    browserToTerminal: false,
  },
};

export default nextConfig;
