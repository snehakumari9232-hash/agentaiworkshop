import { tinyfishLimiter } from "@/lib/concurrency";

const SEARCH_URL = "https://api.search.tinyfish.ai";
const FETCH_URL = "https://api.fetch.tinyfish.ai";
const CACHE_TTL_MS = 30 * 60 * 1000; // 30 minutes

export class FriendlyApiError extends Error {
  constructor(
    message: string,
    public readonly statusCode?: number
  ) {
    super(message);
    this.name = "FriendlyApiError";
  }
}

export interface TinyFishSearchResult {
  position: number;
  title: string;
  snippet: string;
  url: string;
  site_name?: string;
  date?: string;
}

export interface TinyFishSearchResponse {
  query: string;
  results: TinyFishSearchResult[];
  total_results?: number;
  page?: number;
}

export interface TinyFishFetchPage {
  url: string;
  final_url?: string;
  title: string | null;
  text: string;
}

export interface TinyFishFetchError {
  url: string;
  error?: string;
  message?: string;
}

interface CacheEntry {
  page: TinyFishFetchPage;
  expiresAt: number;
}

// In-memory 30-minute cache keyed by URL
const fetchCache = new Map<string, CacheEntry>();
let hasLoggedFirstSearch = false;

function getTinyFishKey(): string {
  const key = process.env.TINYFISH_API_KEY?.trim();
  if (!key || key === "your_tinyfish_api_key_here") {
    throw new FriendlyApiError("Your API key looks wrong", 401);
  }
  return key;
}

function mapHttpError(status: number): FriendlyApiError {
  if (status === 401 || status === 403) {
    return new FriendlyApiError("Your API key looks wrong", status);
  }
  if (status === 429) {
    return new FriendlyApiError("Too many requests, wait a minute", status);
  }
  if (status === 402) {
    return new FriendlyApiError("Daily free limit reached", status);
  }
  return new FriendlyApiError("Couldn't reach TinyFish", status);
}

async function fetchWithRetry429(
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<Response> {
  const attempt = async (): Promise<Response> => {
    try {
      return await fetch(url, {
        ...init,
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      console.error(`[TinyFish] Network/timeout error for ${url}:`, err);
      throw new FriendlyApiError("Couldn't reach TinyFish");
    }
  };

  let res = await attempt();
  if (res.status === 429) {
    console.warn(`[TinyFish] 429 rate limited on ${url}, retrying once after 3s...`);
    await new Promise((r) => setTimeout(r, 3000));
    res = await attempt();
  }

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    console.error(`[TinyFish] HTTP ${res.status} from ${url}: ${body.slice(0, 300)}`);
    throw mapHttpError(res.status);
  }

  return res;
}

export interface SearchParams {
  query: string;
  location?: string;
  language?: string;
  after_date?: string;
  include_domains?: string[];
  exclude_domains?: string[];
}

export async function searchTinyFish(
  params: SearchParams
): Promise<TinyFishSearchResult[]> {
  const apiKey = getTinyFishKey();
  const url = new URL(SEARCH_URL);
  url.searchParams.set("query", params.query);
  url.searchParams.set("location", params.location ?? "IN");
  url.searchParams.set("language", params.language ?? "en");
  if (params.after_date) {
    url.searchParams.set("after_date", params.after_date);
  }
  if (params.include_domains && params.include_domains.length > 0) {
    url.searchParams.set("include_domains", params.include_domains.join(","));
  }
  if (params.exclude_domains && params.exclude_domains.length > 0) {
    url.searchParams.set("exclude_domains", params.exclude_domains.join(","));
  }

  return tinyfishLimiter.run(async () => {
    const res = await fetchWithRetry429(
      url.toString(),
      {
        method: "GET",
        headers: {
          "X-API-Key": apiKey,
        },
      },
      15_000
    );

    const data = (await res.json()) as TinyFishSearchResponse;
    if (!hasLoggedFirstSearch) {
      hasLoggedFirstSearch = true;
      console.log(
        "[TinyFish] Raw first search response:",
        JSON.stringify(data, null, 2).slice(0, 2000)
      );
    }
    return Array.isArray(data.results) ? data.results : [];
  });
}

export interface FetchBatchResult {
  pages: Map<string, TinyFishFetchPage>;
  errors: Map<string, string>;
}

/**
 * Fetches URLs via TinyFish Fetch in batches of max 10, using a 30-minute in-memory cache.
 * Never crashes on individual failed URLs.
 */
export async function fetchTinyFishUrls(urls: string[]): Promise<FetchBatchResult> {
  const apiKey = getTinyFishKey();
  const pages = new Map<string, TinyFishFetchPage>();
  const errors = new Map<string, string>();
  const now = Date.now();

  const toFetch: string[] = [];
  const uniqueUrls = Array.from(new Set(urls));

  for (const u of uniqueUrls) {
    const cached = fetchCache.get(u);
    if (cached && cached.expiresAt > now) {
      pages.set(u, cached.page);
    } else {
      toFetch.push(u);
    }
  }

  if (toFetch.length === 0) {
    return { pages, errors };
  }

  // Split into batches of max 10
  const batches: string[][] = [];
  for (let i = 0; i < toFetch.length; i += 10) {
    batches.push(toFetch.slice(i, i + 10));
  }

  await Promise.all(
    batches.map((batch) =>
      tinyfishLimiter.run(async () => {
        try {
          const res = await fetchWithRetry429(
            FETCH_URL,
            {
              method: "POST",
              headers: {
                "X-API-Key": apiKey,
                "Content-Type": "application/json",
              },
              body: JSON.stringify({ urls: batch }),
            },
            150_000
          );

          const data = (await res.json()) as {
            results?: Array<{
              url: string;
              final_url?: string;
              title?: string | null;
              text?: string;
            }>;
            errors?: Array<TinyFishFetchError | string>;
          };

          for (const item of data.results ?? []) {
            const page: TinyFishFetchPage = {
              url: item.url,
              final_url: item.final_url,
              title: item.title ?? null,
              text: item.text ?? "",
            };
            pages.set(item.url, page);
            fetchCache.set(item.url, {
              page,
              expiresAt: Date.now() + CACHE_TTL_MS,
            });
          }

          for (const errItem of data.errors ?? []) {
            if (typeof errItem === "string") {
              console.warn(`[TinyFish Fetch] Error entry: ${errItem}`);
            } else if (errItem?.url) {
              const msg = errItem.error ?? errItem.message ?? "Fetch failed";
              errors.set(errItem.url, msg);
              console.warn(`[TinyFish Fetch] Failed URL ${errItem.url}: ${msg}`);
            }
          }
        } catch (err) {
          // If it's a fatal auth/quota/rate error, propagate so the user gets the friendly message
          if (
            err instanceof FriendlyApiError &&
            (err.statusCode === 401 ||
              err.statusCode === 402 ||
              err.statusCode === 403 ||
              err.statusCode === 429)
          ) {
            throw err;
          }
          // Otherwise mark batch URLs as failed without crashing
          const msg = err instanceof Error ? err.message : "Fetch failed";
          for (const u of batch) {
            errors.set(u, msg);
          }
        }
      })
    )
  );

  return { pages, errors };
}
