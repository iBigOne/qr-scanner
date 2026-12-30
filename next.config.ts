import type { NextConfig } from "next";

const isDev = process.env.NODE_ENV === "development";

/**
 * Content Security Policy. Images and camera frames are decoded in the
 * browser and are never meant to leave it; `connect-src 'self'` makes that a
 * browser-enforced rule, so even a bug could not send them anywhere else.
 * `wasm-unsafe-eval` lets the decoder run its WebAssembly; `unsafe-eval` is
 * added in development only, where Next.js needs it.
 *
 * If you add the scanner to a site with its own policy, it needs at least
 * `script-src 'wasm-unsafe-eval'`, `img-src blob: data:` and `worker-src blob:`.
 */
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'${isDev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' blob: data:",
  "font-src 'self'",
  "connect-src 'self'",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

const nextConfig: NextConfig = {
  output: "export",
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Content-Security-Policy", value: csp },
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          // The camera is allowed for this site's own pages only, for "Use camera".
          { key: "Permissions-Policy", value: "camera=(self), microphone=(), geolocation=(), payment=(), usb=(), serial=()" },
        ],
      },
    ];
  },
};

export default nextConfig;
