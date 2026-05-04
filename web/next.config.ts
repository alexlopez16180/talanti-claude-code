import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Phase 1: serve the existing HTML preview at the root path. The static
  // file lives at /public/preview.html and brings its own fonts + CSS +
  // companion choreography. Incremental React extraction happens later
  // by adding routes alongside this one (e.g. /app, /pricing) and
  // eventually flipping the rewrite off.
  async rewrites() {
    return [
      { source: "/", destination: "/preview.html" },
    ];
  },
};

export default nextConfig;
