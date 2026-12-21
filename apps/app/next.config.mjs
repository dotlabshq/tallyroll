/* global process */
// The app lives under /app on the gateway's origin (the realm's pages own /auth, /org, /account).
const dev = process.env.NODE_ENV !== 'production'
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ''}`,
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self' data:",
  "img-src 'self' data: blob:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ')

/** @type {import('next').NextConfig} */
export default {
  basePath: '/app',
  // The dev badge sits where the rail's account button is.
  devIndicators: false,
  distDir: process.env.NEXT_DIST_DIR || '.next',
  // The image (apps/app/Dockerfile) runs the standalone server; tracing starts at the repo root,
  // because @tallyroll/flows and the vendored packages live outside apps/app.
  output: 'standalone',
  outputFileTracingRoot: new URL('../../', import.meta.url).pathname,
  // @baseworks/ui and @tallyroll/flows ship TypeScript source.
  transpilePackages: ['@baseworks/ui', '@tallyroll/flows'],
  poweredByHeader: false,
  // Defter → İçe aktar takes a year's books as one file (a busy year is about 0.6 MB).
  experimental: { serverActions: { bodySizeLimit: '8mb' } },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'Content-Security-Policy', value: csp },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
        ],
      },
    ]
  },
}
