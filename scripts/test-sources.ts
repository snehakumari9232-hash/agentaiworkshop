import { config } from "dotenv";
import path from "node:path";
import { TRUSTED_SOURCES } from "../config/sources";
import { fetchTinyFishUrls } from "../lib/tinyfish";

config({ path: path.resolve(process.cwd(), ".env.local") });

async function main() {
  if (!process.env.TINYFISH_API_KEY || process.env.TINYFISH_API_KEY === "your_tinyfish_api_key_here") {
    console.error("Error: Set a valid TINYFISH_API_KEY in .env.local before running test:sources.");
    process.exit(1);
  }

  console.log(`Testing ${TRUSTED_SOURCES.length} trusted sources with TinyFish Fetch...\n`);
  const urls = TRUSTED_SOURCES.map((s) => s.url);
  const { pages, errors } = await fetchTinyFishUrls(urls);

  const rows = TRUSTED_SOURCES.map((source) => {
    const page = pages.get(source.url);
    const err = errors.get(source.url);

    let status: "ok" | "thin" | "failed" = "failed";
    let chars = 0;
    let preview = "";

    if (page && !err) {
      chars = page.text.length;
      status = chars >= 500 ? "ok" : "thin";
      preview = page.text.replace(/\s+/g, " ").trim().slice(0, 120);
    } else {
      preview = err ?? "Failed to fetch";
    }

    return {
      Name: source.name,
      Status: status,
      Chars: chars,
      Preview: preview,
    };
  });

  console.table(rows);

  const okCount = rows.filter((r) => r.Status === "ok").length;
  const thinCount = rows.filter((r) => r.Status === "thin").length;
  const failedCount = rows.filter((r) => r.Status === "failed").length;

  console.log(`\nSummary: ${okCount} ok, ${thinCount} thin, ${failedCount} failed (out of ${rows.length}).`);
}

main().catch((err) => {
  console.error("test:sources failed:", err);
  process.exit(1);
});
