import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: 'standalone',
  // @plaintextops/adk ships TypeScript source (no build step); Next compiles it.
  transpilePackages: ['@plaintextops/adk'],
  experimental: {
    serverActions: {
      bodySizeLimit: '5mb'
    }
  }
};

export default nextConfig;
