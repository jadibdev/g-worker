import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: 'standalone',
  optimizeFonts: false,
  typescript: {
    ignoreBuildErrors: true,
  },
  eslint: {
    ignoreDuringBuilds: true,
  },
};

export default nextConfig;
