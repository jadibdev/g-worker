import type { NextConfig } from "next";

// Demo mode (spec §7, docs/DEMO.md): DEMO_MODE=1 at build time is inlined as
// NEXT_PUBLIC_DEMO_MODE, so the browser picks the demo data source and the
// server refuses every server action and auth route (src/lib/demoMode.ts).
const demoMode = process.env.DEMO_MODE === '1' || process.env.NEXT_PUBLIC_DEMO_MODE === '1';

const nextConfig: NextConfig = {
  output: 'standalone',
  env: { NEXT_PUBLIC_DEMO_MODE: demoMode ? '1' : '0' },
  // @g-worker/adk ships TypeScript source (no build step); Next compiles it.
  transpilePackages: ['@g-worker/adk', 'gmail-worker'],
  experimental: {
    serverActions: {
      bodySizeLimit: '5mb'
    }
  }
};

export default nextConfig;
