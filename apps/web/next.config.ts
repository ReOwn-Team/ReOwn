import type { NextConfig } from "next";
import path from "node:path";

const isDev = process.env.NODE_ENV === "development";
// next build runs from apps/web; the repo root (two levels up) is the tracing/Turbopack root.
const repoRoot = path.resolve(process.cwd(), "../..");

/** Accept only plain http(s)/ws(s) origins from env so a typo can't widen the CSP. */
function originsFromEnv(name: string, protocols: string[]): string[] {
  return (process.env[name] ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean)
    .flatMap((value) => {
      try {
        const url = new URL(value);
        return protocols.includes(url.protocol) && !url.username && !url.password
          ? [url.origin]
          : [];
      } catch {
        return [];
      }
    });
}

// hCaptcha (https://docs.hcaptcha.com/#content-security-policy-settings)
const hcaptcha = ["https://hcaptcha.com", "https://*.hcaptcha.com"];
// Product photos on R2/CDN public hostnames, e.g. IMAGE_CDN_ORIGINS=https://cdn.reown.vn
const imageOrigins = originsFromEnv("IMAGE_CDN_ORIGINS", ["https:"]);
// Realtime endpoint, only if it is not same-origin, e.g. WS_ORIGINS=wss://ws.reown.vn
const wsOrigins = originsFromEnv("WS_ORIGINS", ["wss:"]);

// No-nonce CSP (keeps static/cached rendering). Next injects inline scripts,
// so 'unsafe-inline' is required for script-src; 'unsafe-eval' only in dev.
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline' ${hcaptcha.join(" ")}${isDev ? " 'unsafe-eval'" : ""}`,
  `style-src 'self' 'unsafe-inline' ${hcaptcha.join(" ")}`,
  `img-src ${["'self'", "blob:", "data:", ...hcaptcha, ...imageOrigins].join(" ")}`,
  `connect-src ${["'self'", ...hcaptcha, ...wsOrigins, ...(isDev ? ["ws:", "wss:"] : [])].join(" ")}`,
  `frame-src ${hcaptcha.join(" ")}`,
  "font-src 'self'",
  // heic-to/next decodes HEIC previews in a worker it creates from a blob: URL.
  "worker-src 'self' blob:",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  ...(isDev ? [] : ["upgrade-insecure-requests"]),
].join("; ");

const securityHeaders = [
  { key: "Content-Security-Policy", value: csp },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
  },
  { key: "X-Frame-Options", value: "DENY" },
  // Only meaningful over HTTPS; browsers ignore it on plain HTTP (localhost).
  ...(isDev
    ? []
    : [
        {
          key: "Strict-Transport-Security",
          value: "max-age=63072000; includeSubDomains",
        },
      ]),
];

const nextConfig: NextConfig = {
  outputFileTracingRoot: repoRoot,
  cacheComponents: true,
  partialPrefetching: true,
  async headers() {
    return [{ source: "/(.*)", headers: securityHeaders }];
  },
  turbopack: {
    root: repoRoot,
  },
};

export default nextConfig;
