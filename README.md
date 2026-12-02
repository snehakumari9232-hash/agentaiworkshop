# Opportunity Radar

**Opportunity Radar** helps Indian college students discover **currently open** internships, hackathons, competitions, scholarships, fellowships, and open-source programs matched to their profile using live web data from [TinyFish](https://tinyfish.ai) and [Google Gemini](https://ai.google.dev).

## What It Does

1. **Understands your request & profile** with Gemini (`responseMimeType: "application/json"`) to extract categories, keywords, skills, and targeted search queries.
2. **Gathers live data in parallel** via TinyFish Search (`location=IN`) across 20 trusted Indian and global portals + open-web search, alongside direct listing pages.
3. **Triages & fetches** the most promising live pages with TinyFish Fetch (batched up to 10 URLs with a 30-minute in-memory cache).
4. **Extracts & matches** only currently open or upcoming opportunities (never guessing deadlines), filters out expired items in code, and ranks results by fit score and deadline.
5. **Streams live progress** to a responsive Next.js UI via Server-Sent Events (SSE).

## Setup (4 Steps)

1. **Install dependencies:**
   ```bash
   npm install
   ```

2. **Add your API keys to `.env.local`:**
   Copy `.env.example` to `.env.local` (if not already present) and fill in:
   ```env
   TINYFISH_API_KEY=your_tinyfish_api_key_here
   GEMINI_API_KEY=your_gemini_api_key_here
   GEMINI_MODEL=gemini-2.5-flash
   ```

3. **Test all 20 trusted sources:**
   ```bash
   npm run test:sources
   ```

4. **Start the development server:**
   ```bash
   npm run dev
   ```
   Open [http://localhost:3000](http://localhost:3000).

## Adding or Removing Sources

All 20 trusted sources live in [`config/sources.ts`](config/sources.ts). Each entry has:

```ts
{
  name: "Devfolio",
  url: "https://devfolio.co/hackathons",
  domain: "devfolio.co",
  category: "Hackathons",
  jsHeavy: false,
}
```

Add, edit, or remove entries in `TRUSTED_SOURCES` to customize the portals Opportunity Radar checks.

## Note on `jsHeavy` Sources

Sources marked `jsHeavy: true` (such as Hack2skill, DoraHacks, Unstop, Kaggle, and Buddy4Study) render much of their listing content client-side with JavaScript. They may return thin text (`< 500` characters) when fetched with the TinyFish Fetch API and are prime candidates for the **TinyFish Agent API** (`POST https://agent.tinyfish.ai/v1/automation/run-sse`) in a future version.
