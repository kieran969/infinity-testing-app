import { defineConfig } from "vite";
import vinext from "vinext";
import { cloudflare } from "@cloudflare/vite-plugin";
import { stampBuiltServiceWorker } from "./scripts/stamp-sw.mjs";

export default defineConfig({
  plugins: [
    vinext(),
    cloudflare({
      viteEnvironment: {
        name: "rsc",
        childEnvironments: ["ssr"],
      },
    }),
    {
      name: "infinity-sw-cache",
      apply: "build",
      closeBundle() {
        stampBuiltServiceWorker();
      },
    },
  ],
});
