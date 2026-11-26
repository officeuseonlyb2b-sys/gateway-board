import { defineConfig } from "@lovable.dev/vite-tanstack-config";

export default defineConfig({
  tanstackStart: {
    server: { entry: "server" },
  },

  nitro: {
    // Keep Vercel as the default; the guarded Hostinger staging script opts
    // into Nitro's standalone Node server without changing production deploys.
    preset: process.env.HOSTINGER_STAGING_NODE_SERVER === "1" ? "node-server" : "vercel",
  },
});