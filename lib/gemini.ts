import { GoogleGenAI } from "@google/genai";
import { ALL_CATEGORIES, type OpportunityCategory } from "@/config/sources";
import { geminiLimiter } from "@/lib/concurrency";
import { FriendlyApiError, type TinyFishSearchResult } from "@/lib/tinyfish";
import type {
  OpportunityItem,
  OpportunityMode,
  OpportunityType,
  UnderstoodIntent,
} from "@/lib/types";

const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";
const OPENROUTER_FREE_FALLBACKS = [
  "nvidia/nemotron-3.5-lightning:free",
  "baidu/ernie-5.5-flash-preview:free",
  "google/gemma-4-26b-a4b-it:free",
  "google/gemma-4-31b-it:free",
  "openrouter/free",
];

let stickyOpenRouterModel: string | null = null;

function extractJsonFromText<T>(raw: string): T {
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  try {
    return JSON.parse(cleaned) as T;
  } catch {
    // Try extracting the outermost JSON array or object if the model wrapped it in prose
    const firstBracket = cleaned.indexOf("[");
    const lastBracket = cleaned.lastIndexOf("]");
    const firstBrace = cleaned.indexOf("{");
    const lastBrace = cleaned.lastIndexOf("}");

    const useArray =
      firstBracket !== -1 &&
      lastBracket > firstBracket &&
      (firstBrace === -1 || firstBracket < firstBrace);

    const slice = useArray
      ? cleaned.slice(firstBracket, lastBracket + 1)
      : firstBrace !== -1 && lastBrace > firstBrace
        ? cleaned.slice(firstBrace, lastBrace + 1)
        : cleaned;

    return JSON.parse(slice) as T;
  }
}

async function generateJsonWithOpenRouter<T>(prompt: string): Promise<T> {
  const apiKey = process.env.OPENROUTER_API_KEY!.trim();
  const configured =
    process.env.OPENROUTER_MODEL?.trim() ||
    stickyOpenRouterModel ||
    OPENROUTER_FREE_FALLBACKS[0];
  const modelsToTry = [
    configured,
    ...OPENROUTER_FREE_FALLBACKS.filter((m) => m !== configured),
  ];

  let lastErr: unknown;
  for (let i = 0; i < modelsToTry.length; i++) {
    const currentModel = modelsToTry[i];
    try {
      const res = await fetch(OPENROUTER_URL, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
          "HTTP-Referer": "http://localhost:3000",
          "X-Title": "Opportunity Radar",
        },
        body: JSON.stringify({
          model: currentModel,
          messages: [
            {
              role: "system",
              content:
                "You are a precise JSON API. Respond ONLY with valid JSON (no markdown fences, no commentary).",
            },
            { role: "user", content: prompt },
          ],
          temperature: 0.2,
        }),
        signal: AbortSignal.timeout(60_000),
      });

      if (!res.ok) {
        const errBody = await res.text().catch(() => "");
        console.error(
          `[OpenRouter] HTTP ${res.status} (${currentModel}): ${errBody.slice(0, 300)}`
        );
        if (res.status === 401 || res.status === 403) {
          throw new FriendlyApiError("Your OpenRouter API key looks wrong", 401);
        }
        if (res.status === 402) {
          throw new FriendlyApiError("OpenRouter credit limit reached", 402);
        }
        if ((res.status === 429 || res.status === 503 || res.status === 404) && i < modelsToTry.length - 1) {
          await new Promise((r) => setTimeout(r, 1500));
          continue;
        }
        if (res.status === 429) {
          throw new FriendlyApiError("Too many requests, wait a minute", 429);
        }
        throw new FriendlyApiError("Couldn't reach OpenRouter", res.status);
      }

      const data = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const raw = data.choices?.[0]?.message?.content?.trim() ?? "";
      if (!raw) {
        throw new Error(`Empty response from OpenRouter (${currentModel})`);
      }
      stickyOpenRouterModel = currentModel;
      return extractJsonFromText<T>(raw);
    } catch (err) {
      if (err instanceof FriendlyApiError) throw err;
      lastErr = err;
      console.error(`[OpenRouter] Error (${currentModel}, attempt ${i + 1}):`, err);
      if (i < modelsToTry.length - 1) {
        await new Promise((r) => setTimeout(r, 1500));
        continue;
      }
    }
  }
  throw lastErr;
}

function getGeminiClient(): { ai: GoogleGenAI; model: string } {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === "your_gemini_api_key_here") {
    throw new FriendlyApiError(
      "Set OPENROUTER_API_KEY or GEMINI_API_KEY in .env.local",
      401
    );
  }
  const model = process.env.GEMINI_MODEL?.trim() || "gemini-2.5-flash";
  return { ai: new GoogleGenAI({ apiKey }), model };
}

let stickyFallback: { model: string; expiresAt: number } | null = null;

async function generateJson<T>(prompt: string): Promise<T> {
  const openRouterKey = process.env.OPENROUTER_API_KEY?.trim();
  if (openRouterKey && openRouterKey !== "your_openrouter_api_key_here") {
    return generateJsonWithOpenRouter<T>(prompt);
  }

  const { ai, model } = getGeminiClient();
  const activePrimary =
    stickyFallback && stickyFallback.expiresAt > Date.now()
      ? stickyFallback.model
      : model;
  const fallbacks = ["gemini-3.5-flash-lite", "gemini-2.5-flash"].filter(
    (m) => m !== activePrimary
  );
  const modelsToTry = [activePrimary, ...fallbacks];

  let lastErr: unknown;
  for (let i = 0; i < modelsToTry.length; i++) {
    const currentModel = modelsToTry[i];
    try {
      const response = await ai.models.generateContent({
        model: currentModel,
        contents: prompt,
        config: {
          responseMimeType: "application/json",
        },
      });

      const raw = response.text?.trim() ?? "";
      if (!raw) {
        throw new Error("Empty response from Gemini");
      }
      return JSON.parse(raw) as T;
    } catch (err: unknown) {
      lastErr = err;
      const msg = err instanceof Error ? err.message : String(err);
      console.error(`[Gemini] Error (${currentModel}, attempt ${i + 1}):`, msg);

      if (msg.includes("401") || msg.includes("API_KEY_INVALID") || msg.includes("API key")) {
        throw new FriendlyApiError("Your Gemini API key looks wrong", 401);
      }

      const is429 = msg.includes("429") || msg.includes("RESOURCE_EXHAUSTED");
      const is503 = msg.includes("503") || msg.includes("UNAVAILABLE") || msg.includes("high demand");
      const is404 = msg.includes("404") || msg.includes("NOT_FOUND");

      if ((is503 || is404) && currentModel === model && fallbacks.length > 0) {
        stickyFallback = {
          model: fallbacks[0],
          expiresAt: Date.now() + 5 * 60 * 1000,
        };
      }

      if ((is429 || is503 || is404) && i < modelsToTry.length - 1) {
        await new Promise((r) => setTimeout(r, is429 ? 2000 : 1000));
        continue;
      }

      if (is429) {
        throw new FriendlyApiError("Too many requests, wait a minute", 429);
      }
      if (is503) {
        throw new FriendlyApiError(
          "Gemini is busy right now (high demand). Please try again in a few seconds.",
          503
        );
      }
      throw err;
    }
  }
  throw lastErr;
}

export async function understandUserQuery(
  lookingFor: string,
  profile: string,
  selectedCategory: string,
  todayIso: string
): Promise<UnderstoodIntent> {
  const prompt = `You are helping an Indian college student find currently open opportunities.
Today's date is ${todayIso}.

Student's request ("What are you looking for?"):
${lookingFor}

Student's profile:
${profile || "Not provided"}

Selected category filter: ${selectedCategory || "All"}

Valid categories: ${ALL_CATEGORIES.join(", ")}

Extract structured intent as JSON with this exact schema:
{
  "categories": ["...1 or more from the 6 valid categories; if Selected category is not All, include it..."],
  "keywords": ["5 to 8 specific keywords, e.g. 'machine learning', 'NLP', 'Python', 'stipend'"],
  "skills": ["skills extracted from profile or request"],
  "level": "1st year | 2nd year | 3rd year | final year | graduate",
  "location_preference": "remote | <city> | any",
  "search_queries": [
    "5 short, specific search queries combining keywords with opportunity words like 'internship apply', 'hackathon registration open', 'scholarship 2026-27 last date', 'fellowship 2027 apply'"
  ]
}`;

  const parsed = await geminiLimiter.run(() =>
    generateJson<Partial<UnderstoodIntent>>(prompt)
  );

  const validCats = (parsed.categories ?? []).filter((c): c is OpportunityCategory =>
    ALL_CATEGORIES.includes(c as OpportunityCategory)
  );

  const categories: OpportunityCategory[] =
    selectedCategory && selectedCategory !== "All" && ALL_CATEGORIES.includes(selectedCategory as OpportunityCategory)
      ? [selectedCategory as OpportunityCategory]
      : validCats.length > 0
        ? validCats
        : ALL_CATEGORIES;

  return {
    categories,
    keywords: Array.isArray(parsed.keywords) ? parsed.keywords.slice(0, 8) : [],
    skills: Array.isArray(parsed.skills) ? parsed.skills : [],
    level: parsed.level ?? "3rd year",
    location_preference: parsed.location_preference ?? "any",
    search_queries: Array.isArray(parsed.search_queries)
      ? parsed.search_queries.slice(0, 5)
      : [lookingFor],
  };
}

export interface TriagedUrl {
  url: string;
  reason: string;
}

export async function triageSearchResults(
  results: TinyFishSearchResult[],
  keywords: string[],
  todayIso: string
): Promise<TriagedUrl[]> {
  if (results.length === 0) return [];

  const compact = results.map((r) => ({
    title: r.title,
    snippet: r.snippet,
    url: r.url,
    date: r.date ?? null,
  }));

  const prompt = `Today's date is ${todayIso}.
Keywords: ${keywords.join(", ")}

Below are search results. Pick the 8 most promising URLs that look like a SPECIFIC opportunity page or a live listing page.
REJECT listicles ("top 10", "best", "how to", "tips"), news recaps, winners/results pages, and anything clearly past its date.

Search results:
${JSON.stringify(compact, null, 2)}

Return a JSON array of up to 8 objects:
[
  { "url": "...", "reason": "short reason why this is promising" }
]`;

  const parsed = await geminiLimiter.run(() =>
    generateJson<TriagedUrl[]>(prompt)
  );
  return Array.isArray(parsed) ? parsed.slice(0, 8) : [];
}

interface RawExtractedItem {
  title?: string;
  organization?: string;
  type?: string;
  mode?: string;
  location?: string;
  deadline_text?: string;
  deadline_iso?: string | null;
  eligibility?: string;
  stipend_or_prize?: string | null;
  link?: string;
  evidence?: string;
  keyword_matches?: string[];
  fit_score?: number;
  why_it_fits?: string;
}

const VALID_TYPES: OpportunityType[] = [
  "Internship",
  "Hackathon",
  "Competition",
  "Scholarship",
  "Fellowship",
  "Open Source",
];

const VALID_MODES: OpportunityMode[] = [
  "Online",
  "In-person",
  "Hybrid",
  "Remote",
  "Unknown",
];

export async function extractAndMatchOpportunities(
  pageText: string,
  pageUrl: string,
  sourceName: string,
  todayIso: string,
  keywords: string[],
  profile: string
): Promise<OpportunityItem[]> {
  const truncatedText = pageText.slice(0, 20_000);

  const prompt = `Today's date: ${todayIso}
Source: ${sourceName}
Page URL: ${pageUrl}
User keywords: ${keywords.join(", ")}
Student profile: ${profile || "Indian college student"}

Extract ONLY real, specific opportunities that are currently open or upcoming as of today. Ignore ads, navigation, and expired items. If the page only shows past dates or the program is between cycles, return an empty array. NEVER invent or guess deadlines.

Return a JSON array, max 10 items:
[{
  "title": "...",
  "organization": "...",
  "type": "Internship|Hackathon|Competition|Scholarship|Fellowship|Open Source",
  "mode": "Online|In-person|Hybrid|Remote|Unknown",
  "location": "...",
  "deadline_text": "...",
  "deadline_iso": "YYYY-MM-DD or null",
  "eligibility": "one line",
  "stipend_or_prize": "string or null",
  "link": "the specific opportunity URL if present in the page, otherwise the page URL",
  "evidence": "short quote from the page showing the deadline or open status",
  "keyword_matches": ["which user keywords it matches"],
  "fit_score": 1-10,
  "why_it_fits": "one sentence written directly to the student"
}]

Page content:
${truncatedText}`;

  const rawItems = await geminiLimiter.run(() =>
    generateJson<RawExtractedItem[]>(prompt)
  );

  if (!Array.isArray(rawItems)) return [];

  return rawItems
    .filter((item) => item && item.title && item.organization)
    .slice(0, 10)
    .map((item) => {
      const type = VALID_TYPES.includes(item.type as OpportunityType)
        ? (item.type as OpportunityType)
        : "Competition";
      const mode = VALID_MODES.includes(item.mode as OpportunityMode)
        ? (item.mode as OpportunityMode)
        : "Unknown";
      const score = Number(item.fit_score);
      const fit_score = Number.isFinite(score)
        ? Math.min(10, Math.max(1, Math.round(score)))
        : 5;

      let link = (item.link ?? "").trim();
      if (!link.startsWith("http")) {
        link = pageUrl;
      }

      return {
        title: String(item.title).trim(),
        organization: String(item.organization).trim(),
        type,
        mode,
        location: String(item.location ?? "India").trim(),
        deadline_text: String(item.deadline_text ?? "").trim(),
        deadline_iso:
          item.deadline_iso && /^\d{4}-\d{2}-\d{2}$/.test(item.deadline_iso)
            ? item.deadline_iso
            : null,
        eligibility: String(item.eligibility ?? "Check opportunity page").trim(),
        stipend_or_prize: item.stipend_or_prize
          ? String(item.stipend_or_prize).trim()
          : null,
        link,
        evidence: String(item.evidence ?? "").trim(),
        keyword_matches: Array.isArray(item.keyword_matches)
          ? item.keyword_matches.map(String)
          : [],
        fit_score,
        why_it_fits: String(item.why_it_fits ?? "").trim(),
        source_name: sourceName,
      };
    });
}
