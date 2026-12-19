// Usage: npm run set-api-url -- https://kickboard-api.<you>.workers.dev
// Points the extension's production build at the deployed API and sets the store listing's homepage.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const envFile = `${root}apps/chrome/.env.production`;
const raw = process.argv[2];
if (raw === "--check") {
  // Used by `npm run package`: refuse to package a store build that would call localhost.
  if (!existsSync(envFile)) {
    console.error("No production API URL. Run: npm run set-api-url -- https://<your-worker-url>");
    process.exit(1);
  }
  process.exit(0);
}
if (!raw) {
  console.error("Usage: npm run set-api-url -- https://kickboard-api.<you>.workers.dev");
  process.exit(1);
}
const url = new URL(raw);
if (url.protocol !== "https:") {
  console.error("The production API must use https://");
  process.exit(1);
}
writeFileSync(envFile, `# Written by scripts/set-api-url.mjs\nVITE_API_URL=${url.origin}\n`);
const manifestPath = `${root}apps/chrome/public/manifest.json`;
const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
manifest.homepage_url = `${url.origin}/support`;
writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n");
console.log(`API URL set to ${url.origin}
Next:
  npm run package   -> apps/chrome/kickboard-chrome.zip
  Store listing     -> privacy policy: ${url.origin}/privacy, support: ${url.origin}/support`);
