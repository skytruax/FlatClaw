import type { NextConfig } from "next";

// The isolated calculation worker is launched outside the Next bundle.
const pythonWorker = [
  "lib/flatcode/python-worker.mjs", "node_modules/@pydantic/monty/package.json", "node_modules/@pydantic/monty/dist/**/*",
  "node_modules/@bytecodealliance/preview2-shim/**/*", "node_modules/@opentelemetry/api/**/*",
];

const nextConfig: NextConfig = {
  // Standalone output: `next build` emits a self-contained server + traced
  // node_modules under .next/standalone, so the runtime image needs no dev
  // deps and no `next` install. Required for the control container
  // (infra/control/Dockerfile).
  output: "standalone",
  outputFileTracingIncludes: {
    "/api/portal/me/gateway/*": pythonWorker,
    "/api/flatcode/v1/mcp/*": pythonWorker,
  },

  // better-sqlite3 is a native module (a compiled .node). Keep it external so
  // Next copies it into the standalone node_modules instead of trying to bundle
  // it — bundling a native addon breaks at runtime.
  serverExternalPackages: ["better-sqlite3"],
};

export default nextConfig;
