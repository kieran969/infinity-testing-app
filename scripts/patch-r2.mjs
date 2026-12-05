/**
 * Adds the optional SHEETS R2 binding to the built Wrangler config.
 * The default wrangler.jsonc omits it so accounts without R2 can deploy.
 */
import { readFileSync, writeFileSync } from "fs";

const path = "dist/server/wrangler.json";
const config = JSON.parse(readFileSync(path, "utf8"));
config.r2_buckets = [
  {
    binding: "SHEETS",
    bucket_name: "infinity-testing-app-sheets",
  },
];
writeFileSync(path, JSON.stringify(config, null, 2));
console.log("Added SHEETS R2 binding to", path);
