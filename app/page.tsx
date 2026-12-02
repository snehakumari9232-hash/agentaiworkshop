"use client";

import { useEffect, useMemo, useState } from "react";
import {
  Radar,
  Search,
  Sparkles,
  Check,
  Loader2,
  AlertCircle,
  Moon,
  Sun,
  Clock,
  SlidersHorizontal,
} from "lucide-react";
import { ALL_CATEGORIES } from "@/config/sources";
import { OpportunityCard } from "@/components/OpportunityCard";
import { SourcesPanel } from "@/components/SourcesPanel";
import type {
  OpportunityItem,
  OpportunityType,
  PipelineStep,
  RadarSSEEvent,
  SourceReport,
  UnderstoodIntent,
} from "@/lib/types";

const STEPS: Array<{ key: PipelineStep; label: string }> = [
  { key: "understanding", label: "Understanding you" },
  { key: "searching", label: "Searching trusted sites" },
  { key: "reading", label: "Reading pages" },
  { key: "matching", label: "Matching" },
  { key: "done", label: "Done" },
];

const EXAMPLES = [
  {
    label: "Paid AI/ML internship, 3rd year B.Tech",
    lookingFor: "Paid AI/ML or data science internship, remote or Bangalore",
    profile:
      "3rd year B.Tech CSE, tier-2 college in Pune. Skills: Python, PyTorch, NLP, FastAPI, Git. Looking for summer or part-time paid roles.",
    category: "Internships",
  },
  {
    label: "Hackathons for beginners in web dev",
    lookingFor: "Beginner-friendly online or India hackathons in web development",
    profile:
      "2nd year B.Tech IT student in Delhi. Skills: React, Next.js, TypeScript, Tailwind CSS, Node.js. First-time hackathon participant.",
    category: "Hackathons",
  },
  {
    label: "Scholarships for engineering students",
    lookingFor: "Merit or need-based scholarships and research fellowships for engineering undergrads",
    profile:
      "2nd year B.E. Electronics student in Chennai, 8.9 CGPA. Interested in embedded systems, robotics, and funded academic programs.",
    category: "Scholarships",
  },
];

const TYPE_FILTERS: Array<"All" | OpportunityType> = [
  "All",
  "Internship",
  "Hackathon",
  "Competition",
  "Scholarship",
  "Fellowship",
  "Open Source",
];

interface PagePill {
  url: string;
  sourceName: string;
  status: "fetching" | "ok" | "thin" | "failed";
}

export default function HomePage() {
  const [darkMode, setDarkMode] = useState(false);

  // Form state
  const [lookingFor, setLookingFor] = useState("");
  const [profile, setProfile] = useState("");
  const [selectedCategory, setSelectedCategory] = useState<string>("All");

  // Pipeline state
  const [isRunning, setIsRunning] = useState(false);
  const [currentStep, setCurrentStep] = useState<PipelineStep | null>(null);
  const [stepMessage, setStepMessage] = useState("");
  const [understood, setUnderstood] = useState<UnderstoodIntent | null>(null);
  const [pagePills, setPagePills] = useState<PagePill[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Results state
  const [hasSearched, setHasSearched] = useState(false);
  const [opportunities, setOpportunities] = useState<OpportunityItem[]>([]);
  const [sources, setSources] = useState<SourceReport[]>([]);

  // Filter & sort state
  const [typeFilter, setTypeFilter] = useState<"All" | OpportunityType>("All");
  const [closingSoon, setClosingSoon] = useState(false);
  const [sortBy, setSortBy] = useState<"fit" | "deadline">("fit");

  useEffect(() => {
    const prefersDark =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-color-scheme: dark)").matches;
    setDarkMode(prefersDark);
  }, []);

  useEffect(() => {
    if (typeof document !== "undefined") {
      document.documentElement.classList.toggle("dark", darkMode);
    }
  }, [darkMode]);

  const applyExample = (ex: (typeof EXAMPLES)[number]) => {
    setLookingFor(ex.lookingFor);
    setProfile(ex.profile);
    setSelectedCategory(ex.category);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!lookingFor.trim() || isRunning) return;

    setIsRunning(true);
    setHasSearched(true);
    setErrorMsg(null);
    setCurrentStep("understanding");
    setStepMessage("Starting Opportunity Radar...");
    setUnderstood(null);
    setPagePills([]);
    setOpportunities([]);
    setSources([]);
    setTypeFilter("All");
    setClosingSoon(false);

    try {
      const res = await fetch("/api/radar", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          lookingFor,
          profile,
          category: selectedCategory,
        }),
      });

      if (!res.ok || !res.body) {
        const errData = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(errData.error || "Could not start search");
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const parts = buffer.split("\n\n");
        buffer = parts.pop() ?? "";

        for (const part of parts) {
          const line = part.trim();
          if (!line.startsWith("data: ")) continue;
          const jsonStr = line.slice(6);
          const event = JSON.parse(jsonStr) as RadarSSEEvent;

          if (event.type === "step") {
            setCurrentStep(event.step);
            setStepMessage(event.message);
          } else if (event.type === "understood") {
            setUnderstood(event.data);
          } else if (event.type === "reading_page") {
            setPagePills((prev) => {
              const idx = prev.findIndex((p) => p.url === event.url);
              if (idx >= 0) {
                const updated = [...prev];
                updated[idx] = {
                  url: event.url,
                  sourceName: event.sourceName,
                  status: event.status,
                };
                return updated;
              }
              return [
                ...prev,
                {
                  url: event.url,
                  sourceName: event.sourceName,
                  status: event.status,
                },
              ];
            });
          } else if (event.type === "result") {
            setOpportunities(event.opportunities);
            setSources(event.sources);
          } else if (event.type === "error") {
            setErrorMsg(event.message);
          }
        }
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : "Something went wrong. Please try again."
      );
    } finally {
      setIsRunning(false);
    }
  };

  const filteredOpportunities = useMemo(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    return opportunities
      .filter((item) => {
        if (typeFilter !== "All" && item.type !== typeFilter) return false;
        if (closingSoon) {
          if (!item.deadline_iso) return false;
          const d = new Date(`${item.deadline_iso}T00:00:00`);
          const days = Math.ceil(
            (d.getTime() - today.getTime()) / (1000 * 60 * 60 * 24)
          );
          if (days < 0 || days > 14) return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (sortBy === "deadline") {
          if (a.deadline_iso && b.deadline_iso) {
            return a.deadline_iso.localeCompare(b.deadline_iso);
          }
          if (a.deadline_iso) return -1;
          if (b.deadline_iso) return 1;
          return b.fit_score - a.fit_score;
        }
        return b.fit_score - a.fit_score;
      });
  }, [opportunities, typeFilter, closingSoon, sortBy]);

  const currentStepIndex = currentStep
    ? STEPS.findIndex((s) => s.key === currentStep)
    : -1;

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 transition-colors dark:bg-slate-950 dark:text-slate-100">
      {/* Top Bar */}
      <header className="border-b border-slate-200/80 bg-white/80 backdrop-blur dark:border-slate-800 dark:bg-slate-900/80">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3 sm:px-6">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-600 text-white shadow-sm">
              <Radar className="h-5 w-5" />
            </div>
            <span className="text-base font-bold tracking-tight">
              Opportunity Radar
            </span>
          </div>

          <button
            type="button"
            onClick={() => setDarkMode((v) => !v)}
            aria-label="Toggle dark mode"
            className="rounded-xl border border-slate-200 bg-white p-2 text-slate-600 transition hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
          >
            {darkMode ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-10 space-y-8">
        {/* Hero & Search Form */}
        <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8 dark:border-slate-800 dark:bg-slate-900">
          <div className="max-w-2xl">
            <h1 className="text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl dark:text-white">
              Opportunity Radar
            </h1>
            <p className="mt-2 text-base text-slate-600 dark:text-slate-300">
              Live opportunities from 20 trusted sources, matched to you
            </p>
          </div>

          {/* Example buttons */}
          <div className="mt-5 flex flex-wrap items-center gap-2">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Try an example:
            </span>
            {EXAMPLES.map((ex) => (
              <button
                key={ex.label}
                type="button"
                onClick={() => applyExample(ex)}
                className="rounded-full border border-indigo-200 bg-indigo-50/70 px-3 py-1 text-xs font-medium text-indigo-700 transition hover:bg-indigo-100 dark:border-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-300 dark:hover:bg-indigo-900/60"
              >
                {ex.label}
              </button>
            ))}
          </div>

          <form onSubmit={handleSubmit} className="mt-6 space-y-5">
            <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
              <div>
                <label
                  htmlFor="lookingFor"
                  className="block text-sm font-medium text-slate-700 dark:text-slate-200"
                >
                  What are you looking for?
                </label>
                <textarea
                  id="lookingFor"
                  rows={3}
                  required
                  value={lookingFor}
                  onChange={(e) => setLookingFor(e.target.value)}
                  placeholder="e.g. paid ML internship, remote, or AI hackathons with cash prizes"
                  className="mt-1.5 w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:placeholder:text-slate-500 dark:focus:bg-slate-800"
                />
              </div>

              <div>
                <label
                  htmlFor="profile"
                  className="block text-sm font-medium text-slate-700 dark:text-slate-200"
                >
                  About you
                </label>
                <textarea
                  id="profile"
                  rows={3}
                  value={profile}
                  onChange={(e) => setProfile(e.target.value)}
                  placeholder="Course, year, college/city, skills, interests (e.g. 3rd year B.Tech CSE, Mumbai, Python & React)"
                  className="mt-1.5 w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:placeholder:text-slate-500 dark:focus:bg-slate-800"
                />
              </div>
            </div>

            {/* Category chips */}
            <div>
              <span className="block text-xs font-medium text-slate-500 dark:text-slate-400">
                Category
              </span>
              <div className="mt-2 flex flex-wrap gap-2">
                {["All", ...ALL_CATEGORIES].map((cat) => {
                  const active = selectedCategory === cat;
                  return (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setSelectedCategory(cat)}
                      className={`rounded-full px-3.5 py-1.5 text-xs font-medium transition ${
                        active
                          ? "bg-indigo-600 text-white shadow-xs dark:bg-indigo-500"
                          : "border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
                      }`}
                    >
                      {cat}
                    </button>
                  );
                })}
              </div>
            </div>

            <button
              type="submit"
              disabled={isRunning || !lookingFor.trim()}
              className="inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-indigo-600 px-6 py-3.5 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-60 sm:w-auto dark:bg-indigo-500 dark:hover:bg-indigo-600"
            >
              {isRunning ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Scanning live sources...
                </>
              ) : (
                <>
                  <Search className="h-4 w-4" />
                  Find opportunities
                </>
              )}
            </button>
          </form>
        </section>

        {/* Live Progress Tracker */}
        {currentStep && (
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-800 dark:text-slate-100">
                <Sparkles className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
                <span>{stepMessage}</span>
              </div>
            </div>

            <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-5">
              {STEPS.map((s, idx) => {
                const isDone =
                  currentStep === "done" || idx < currentStepIndex;
                const isActive =
                  currentStep !== "done" && idx === currentStepIndex;

                return (
                  <div
                    key={s.key}
                    className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-xs font-medium ${
                      isDone
                        ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300"
                        : isActive
                          ? "border-indigo-200 bg-indigo-50 text-indigo-700 dark:border-indigo-800 dark:bg-indigo-950/50 dark:text-indigo-300"
                          : "border-slate-100 bg-slate-50 text-slate-400 dark:border-slate-800 dark:bg-slate-800/40 dark:text-slate-500"
                    }`}
                  >
                    {isDone ? (
                      <Check className="h-3.5 w-3.5 shrink-0" />
                    ) : isActive ? (
                      <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                    ) : (
                      <span className="h-2 w-2 shrink-0 rounded-full bg-current opacity-40" />
                    )}
                    <span className="truncate">{s.label}</span>
                  </div>
                );
              })}
            </div>

            {/* Extracted keywords */}
            {understood && understood.keywords.length > 0 && (
              <div className="mt-4 flex flex-wrap items-center gap-1.5">
                <span className="mr-1 text-xs font-medium text-slate-500 dark:text-slate-400">
                  Understood keywords:
                </span>
                {understood.keywords.map((kw) => (
                  <span
                    key={kw}
                    className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-medium text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300"
                  >
                    {kw}
                  </span>
                ))}
              </div>
            )}

            {/* Page reading pills */}
            {pagePills.length > 0 && (
              <div className="mt-3 flex flex-wrap gap-1.5">
                {pagePills.slice(0, 20).map((pill) => (
                  <span
                    key={pill.url}
                    title={pill.url}
                    className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                      pill.status === "ok"
                        ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300"
                        : pill.status === "thin"
                          ? "bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300"
                          : pill.status === "failed"
                            ? "bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-300"
                            : "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                    }`}
                  >
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${
                        pill.status === "ok"
                          ? "bg-emerald-500"
                          : pill.status === "thin"
                            ? "bg-amber-500"
                            : pill.status === "failed"
                              ? "bg-red-500"
                              : "bg-indigo-500 animate-pulse"
                      }`}
                    />
                    {pill.sourceName}
                  </span>
                ))}
              </div>
            )}
          </section>
        )}

        {/* Friendly Error Banner */}
        {errorMsg && (
          <div className="flex items-center gap-3 rounded-2xl border border-red-200 bg-red-50 px-5 py-4 text-sm text-red-800 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200">
            <AlertCircle className="h-5 w-5 shrink-0 text-red-600 dark:text-red-400" />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* Results Section */}
        {hasSearched && !isRunning && !errorMsg && (
          <section className="space-y-5">
            {/* Filters above results */}
            <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:flex-row sm:items-center sm:justify-between dark:border-slate-800 dark:bg-slate-900">
              <div className="flex flex-wrap items-center gap-1.5">
                {TYPE_FILTERS.map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setTypeFilter(t)}
                    className={`rounded-full px-3 py-1 text-xs font-medium transition ${
                      typeFilter === t
                        ? "bg-indigo-600 text-white dark:bg-indigo-500"
                        : "bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
                    }`}
                  >
                    {t}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => setClosingSoon((v) => !v)}
                  className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition ${
                    closingSoon
                      ? "border-red-300 bg-red-50 text-red-700 dark:border-red-800 dark:bg-red-950/50 dark:text-red-300"
                      : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                  }`}
                >
                  <Clock className="h-3.5 w-3.5" />
                  Closing soon
                </button>

                <div className="flex items-center gap-1.5 text-xs">
                  <SlidersHorizontal className="h-3.5 w-3.5 text-slate-400" />
                  <select
                    value={sortBy}
                    onChange={(e) =>
                      setSortBy(e.target.value as "fit" | "deadline")
                    }
                    className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                  >
                    <option value="fit">Sort: Best match</option>
                    <option value="deadline">Sort: Deadline</option>
                  </select>
                </div>
              </div>
            </div>

            {filteredOpportunities.length === 0 ? (
              <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center shadow-sm dark:border-slate-800 dark:bg-slate-900">
                <p className="text-base font-semibold text-slate-800 dark:text-slate-100">
                  No currently open opportunities matched your filters.
                </p>
                <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                  Try broadening your keywords, switching category to &ldquo;All&rdquo;, or
                  turning off the &ldquo;Closing soon&rdquo; filter.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
                {filteredOpportunities.map((item, idx) => (
                  <OpportunityCard
                    key={`${item.title}-${item.organization}-${idx}`}
                    item={item}
                  />
                ))}
              </div>
            )}
          </section>
        )}

        {/* Collapsible Sources Panel */}
        <SourcesPanel sources={sources} />
      </main>
    </div>
  );
}
