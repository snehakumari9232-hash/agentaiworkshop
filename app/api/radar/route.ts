import { NextRequest } from "next/server";
import { TRUSTED_SOURCES, type TrustedSource } from "@/config/sources";
import {
  extractAndMatchOpportunities,
  triageSearchResults,
  understandUserQuery,
} from "@/lib/gemini";
import {
  fetchTinyFishUrls,
  FriendlyApiError,
  searchTinyFish,
  type TinyFishSearchResult,
} from "@/lib/tinyfish";
import type {
  OpportunityItem,
  RadarSSEEvent,
  SourceReport,
  SourceStatus,
} from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const EXCLUDED_OPEN_WEB_DOMAINS = [
  "instagram.com",
  "facebook.com",
  "x.com",
  "twitter.com",
  "linkedin.com",
  "youtube.com",
  "reddit.com",
  "pinterest.com",
  "quora.com",
  "medium.com",
];

function formatDateIso(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function getHostname(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return "";
  }
}

function findSourceForUrl(
  url: string,
  sources: TrustedSource[]
): TrustedSource | undefined {
  const host = getHostname(url);
  return sources.find(
    (s) => host === s.domain || host.endsWith(`.${s.domain}`)
  );
}

function slugifyKeyword(keyword: string): string {
  return keyword
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function normalizeKey(title: string, org: string): string {
  const clean = (s: string) =>
    s
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
  return `${clean(title)}::${clean(org)}`;
}

function infoRichness(item: OpportunityItem): number {
  let score = 0;
  if (item.deadline_iso) score += 3;
  if (item.stipend_or_prize) score += 2;
  if (item.evidence) score += 1;
  if (item.link) score += 1;
  score += item.keyword_matches.length * 0.1;
  return score;
}

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as {
    lookingFor?: string;
    profile?: string;
    category?: string;
  };

  const lookingFor = (body.lookingFor ?? "").trim();
  const profile = (body.profile ?? "").trim();
  const selectedCategory = (body.category ?? "All").trim();

  if (!lookingFor) {
    return new Response(
      JSON.stringify({ error: "Please describe what you are looking for." }),
      { status: 400, headers: { "Content-Type": "application/json" } }
    );
  }

  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      const send = (event: RadarSSEEvent) => {
        controller.enqueue(
          encoder.encode(`data: ${JSON.stringify(event)}\n\n`)
        );
      };

      try {
        const now = new Date();
        const todayIso = formatDateIso(now);
        const sixtyDaysAgo = new Date(now.getTime() - 60 * 24 * 60 * 60 * 1000);
        const afterDateIso = formatDateIso(sixtyDaysAgo);

        // ============================================================
        // STEP 1: UNDERSTAND (Gemini)
        // ============================================================
        send({
          type: "step",
          step: "understanding",
          message: "Understanding your profile and goals...",
        });

        const understood = await understandUserQuery(
          lookingFor,
          profile,
          selectedCategory,
          todayIso
        );

        console.log("[Radar] Step 1 Understood:", {
          categories: understood.categories,
          keywords: understood.keywords,
          queries: understood.search_queries,
        });

        send({ type: "understood", data: understood });

        // ============================================================
        // STEP 2: GATHER (A: Search + B: Listing URLs in parallel)
        // ============================================================
        send({
          type: "step",
          step: "searching",
          message: "Searching trusted Indian & global portals...",
        });

        const activeSources = TRUSTED_SOURCES.filter((s) =>
          understood.categories.includes(s.category)
        );
        const includeDomains = activeSources.map((s) => s.domain);

        // A) Keyword searches
        const searchPromises: Promise<TinyFishSearchResult[]>[] = [
          ...understood.search_queries.map((query) =>
            searchTinyFish({
              query,
              location: "IN",
              language: "en",
              after_date: afterDateIso,
              include_domains: includeDomains,
            }).catch((err) => {
              if (err instanceof FriendlyApiError) throw err;
              console.warn(`[Radar] Search failed for "${query}":`, err);
              return [];
            })
          ),
          // One extra open-web search with the best query
          searchTinyFish({
            query: understood.search_queries[0] ?? lookingFor,
            location: "IN",
            language: "en",
            after_date: afterDateIso,
            exclude_domains: EXCLUDED_OPEN_WEB_DOMAINS,
          }).catch((err) => {
            if (err instanceof FriendlyApiError) throw err;
            console.warn("[Radar] Open-web search failed:", err);
            return [];
          }),
        ];

        // B) Source listing pages + Internshala keyword URLs
        const listingUrls = activeSources.map((s) => s.url);
        const internshalaUrls: string[] = [];
        if (understood.categories.includes("Internships")) {
          for (const kw of understood.keywords.slice(0, 2)) {
            const slug = slugifyKeyword(kw);
            if (slug) {
              internshalaUrls.push(
                `https://internshala.com/internships/${slug}-internship/`
              );
            }
          }
        }

        const searchResultBatches = await Promise.all(searchPromises);
        const rawSearchResults = searchResultBatches.flat();

        // Merge, dedupe by URL, max 3 URLs per domain
        const seenUrls = new Set<string>();
        const domainCounts = new Map<string, number>();
        const dedupedSearchResults: TinyFishSearchResult[] = [];

        for (const r of rawSearchResults) {
          if (!r.url || seenUrls.has(r.url)) continue;
          const host = getHostname(r.url);
          const count = domainCounts.get(host) ?? 0;
          if (count >= 3) continue;
          seenUrls.add(r.url);
          domainCounts.set(host, count + 1);
          dedupedSearchResults.push(r);
        }

        console.log(
          `[Radar] Step 2 Search found ${rawSearchResults.length} raw -> ${dedupedSearchResults.length} deduped results`
        );

        // ============================================================
        // STEP 3: TRIAGE SEARCH RESULTS (Gemini)
        // ============================================================
        const triaged = await triageSearchResults(
          dedupedSearchResults,
          understood.keywords,
          todayIso
        );

        console.log("[Radar] Step 3 Triaged URLs:", triaged);

        // ============================================================
        // STEP 4: FETCH
        // ============================================================
        send({
          type: "step",
          step: "reading",
          message: "Reading live opportunity pages...",
        });

        const urlsToFetch = Array.from(
          new Set([
            ...listingUrls,
            ...internshalaUrls,
            ...triaged.map((t) => t.url),
          ])
        );

        for (const u of urlsToFetch) {
          const matchedSource = findSourceForUrl(u, TRUSTED_SOURCES);
          send({
            type: "reading_page",
            url: u,
            sourceName: matchedSource?.name ?? getHostname(u),
            status: "fetching",
          });
        }

        const { pages, errors } = await fetchTinyFishUrls(urlsToFetch);

        const sourceStatusMap = new Map<
          string,
          { status: SourceStatus; chars: number }
        >();

        for (const s of TRUSTED_SOURCES) {
          if (!understood.categories.includes(s.category)) {
            sourceStatusMap.set(s.name, { status: "unused", chars: 0 });
            continue;
          }
          const page = pages.get(s.url);
          if (!page || errors.has(s.url)) {
            sourceStatusMap.set(s.name, { status: "failed", chars: 0 });
          } else if (page.text.length < 500) {
            sourceStatusMap.set(s.name, {
              status: "thin",
              chars: page.text.length,
            });
          } else {
            sourceStatusMap.set(s.name, {
              status: "ok",
              chars: page.text.length,
            });
          }
        }

        for (const u of urlsToFetch) {
          const matchedSource = findSourceForUrl(u, TRUSTED_SOURCES);
          const sourceName = matchedSource?.name ?? getHostname(u);
          const page = pages.get(u);
          const chars = page?.text.length ?? 0;
          const status: "ok" | "thin" | "failed" =
            !page || errors.has(u) ? "failed" : chars < 500 ? "thin" : "ok";

          console.log(`[Radar] Step 4 Fetched ${u} -> ${status} (${chars} chars)`);
          send({
            type: "reading_page",
            url: u,
            sourceName,
            status,
          });
        }

        // ============================================================
        // STEP 5: EXTRACT AND MATCH (Gemini, max 4 parallel)
        // ============================================================
        send({
          type: "step",
          step: "matching",
          message: "Extracting open deadlines and matching to your profile...",
        });

        const extractablePages = Array.from(pages.values()).filter((p) => {
          if (p.text.length < 500) {
            return false; // Ignore thin/empty pages (including thin Internshala keyword pages)
          }
          return true;
        });

        let extractedSuccessPages = 0;
        let lastRateLimitError: FriendlyApiError | null = null;

        const extractedPerPage = await Promise.all(
          extractablePages.map(async (page) => {
            const matchedSource = findSourceForUrl(page.url, TRUSTED_SOURCES);
            const sourceName = matchedSource?.name ?? (getHostname(page.url) || "Web");
            try {
              const items = await extractAndMatchOpportunities(
                page.text,
                page.url,
                sourceName,
                todayIso,
                understood.keywords,
                profile
              );
              extractedSuccessPages++;
              console.log(
                `[Radar] Step 5 Extracted ${items.length} items from ${page.url}`
              );
              return items;
            } catch (err) {
              if (err instanceof FriendlyApiError) {
                if (err.statusCode === 429 || err.statusCode === 503) {
                  lastRateLimitError = err;
                  console.warn(`[Radar] Skipping ${page.url} after ${err.statusCode}: ${err.message}`);
                  return [];
                }
                throw err;
              }
              console.warn(`[Radar] Extraction failed for ${page.url}:`, err);
              return [];
            }
          })
        );

        if (extractedSuccessPages === 0 && lastRateLimitError) {
          throw lastRateLimitError;
        }

        const allExtracted = extractedPerPage.flat();

        // ============================================================
        // STEP 6: VALIDATE AND RANK (in code)
        // ============================================================
        let droppedExpired = 0;
        const activeItems: OpportunityItem[] = [];

        for (const item of allExtracted) {
          if (item.deadline_iso && item.deadline_iso < todayIso) {
            droppedExpired++;
            continue;
          }
          activeItems.push(item);
        }

        console.log(
          `[Radar] Step 6 Validated: ${allExtracted.length} raw -> dropped ${droppedExpired} expired -> ${activeItems.length} active`
        );

        // Dedupe by normalized title + organization
        const dedupedMap = new Map<string, OpportunityItem>();
        for (const item of activeItems) {
          const key = normalizeKey(item.title, item.organization);
          const existing = dedupedMap.get(key);
          if (!existing || infoRichness(item) > infoRichness(existing)) {
            dedupedMap.set(key, item);
          }
        }

        const ranked = Array.from(dedupedMap.values())
          .sort((a, b) => {
            if (b.fit_score !== a.fit_score) {
              return b.fit_score - a.fit_score;
            }
            if (a.deadline_iso && b.deadline_iso) {
              return a.deadline_iso.localeCompare(b.deadline_iso);
            }
            if (a.deadline_iso) return -1;
            if (b.deadline_iso) return 1;
            return 0;
          })
          .slice(0, 30);

        const countBySource = new Map<string, number>();
        for (const item of ranked) {
          countBySource.set(
            item.source_name,
            (countBySource.get(item.source_name) ?? 0) + 1
          );
        }

        const sourcesReport: SourceReport[] = TRUSTED_SOURCES.map((s) => {
          const st = sourceStatusMap.get(s.name) ?? {
            status: "unused" as SourceStatus,
            chars: 0,
          };
          return {
            name: s.name,
            url: s.url,
            category: s.category,
            jsHeavy: s.jsHeavy,
            status: st.status,
            chars: st.chars,
            opportunitiesCount: countBySource.get(s.name) ?? 0,
          };
        });

        send({
          type: "step",
          step: "done",
          message: `Found ${ranked.length} live opportunities`,
        });

        send({
          type: "result",
          opportunities: ranked,
          sources: sourcesReport,
          stats: {
            searchResultsCount: dedupedSearchResults.length,
            pagesFetched: pages.size,
            extractedRaw: allExtracted.length,
            droppedExpired,
          },
        });
      } catch (err) {
        const message =
          err instanceof FriendlyApiError
            ? err.message
            : "Something went wrong while searching. Please try again.";
        console.error("[Radar] Pipeline error:", err);
        send({ type: "error", message });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}
