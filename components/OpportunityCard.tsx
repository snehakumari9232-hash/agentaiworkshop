"use client";

import { ExternalLink, MapPin, Calendar, Award, CheckCircle2 } from "lucide-react";
import type { OpportunityItem, OpportunityType } from "@/lib/types";

const TYPE_BADGE_CLASSES: Record<OpportunityType, string> = {
  Internship:
    "bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/60 dark:text-indigo-300 dark:border-indigo-800",
  Hackathon:
    "bg-violet-50 text-violet-700 border-violet-200 dark:bg-violet-950/60 dark:text-violet-300 dark:border-violet-800",
  Competition:
    "bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800",
  Scholarship:
    "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800",
  Fellowship:
    "bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/60 dark:text-sky-300 dark:border-sky-800",
  "Open Source":
    "bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800",
};

function getDaysUntil(deadlineIso: string | null): number | null {
  if (!deadlineIso) return null;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const target = new Date(`${deadlineIso}T00:00:00`);
  if (Number.isNaN(target.getTime())) return null;
  return Math.ceil((target.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
}

function getScoreClasses(score: number): string {
  if (score >= 8) {
    return "border-emerald-500 bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-600";
  }
  if (score >= 5) {
    return "border-amber-500 bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-600";
  }
  return "border-slate-300 bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700";
}

export function OpportunityCard({ item }: { item: OpportunityItem }) {
  const daysLeft = getDaysUntil(item.deadline_iso);
  const isUrgent = daysLeft !== null && daysLeft >= 0 && daysLeft <= 7;

  return (
    <article className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-5 shadow-sm transition hover:shadow-md dark:border-slate-800 dark:bg-slate-900">
      <div>
        {/* Top row: Type badge + Fit score circle */}
        <div className="flex items-start justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium ${TYPE_BADGE_CLASSES[item.type]}`}
            >
              {item.type}
            </span>
            <span className="text-xs text-slate-500 dark:text-slate-400">
              via {item.source_name}
            </span>
          </div>

          <div
            title={`Fit score: ${item.fit_score}/10`}
            className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full border-2 text-sm font-bold ${getScoreClasses(
              item.fit_score
            )}`}
          >
            {item.fit_score}
          </div>
        </div>

        {/* Title & Organization */}
        <h3 className="mt-3 text-base font-semibold leading-snug text-slate-900 dark:text-slate-100">
          {item.title}
        </h3>
        <p className="mt-0.5 text-sm font-medium text-indigo-600 dark:text-indigo-400">
          {item.organization}
        </p>

        {/* Metadata */}
        <div className="mt-3 space-y-1.5 text-xs text-slate-600 dark:text-slate-300">
          <div className="flex items-center gap-1.5">
            <MapPin className="h-3.5 w-3.5 shrink-0 text-slate-400" />
            <span>
              {item.mode}
              {item.location ? ` • ${item.location}` : ""}
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            <Calendar
              className={`h-3.5 w-3.5 shrink-0 ${
                isUrgent ? "text-red-500" : "text-slate-400"
              }`}
            />
            {item.deadline_iso ? (
              <span
                className={
                  isUrgent
                    ? "font-semibold text-red-600 dark:text-red-400"
                    : "text-slate-700 dark:text-slate-200"
                }
              >
                {item.deadline_text || item.deadline_iso}
                {daysLeft !== null && daysLeft >= 0
                  ? ` (${daysLeft === 0 ? "Today" : `${daysLeft}d left`})`
                  : ""}
              </span>
            ) : (
              <span className="text-slate-400 dark:text-slate-500">
                Deadline not listed - check link
              </span>
            )}
          </div>

          {item.stipend_or_prize && (
            <div className="flex items-center gap-1.5">
              <Award className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
              <span className="font-medium text-slate-700 dark:text-slate-200">
                {item.stipend_or_prize}
              </span>
            </div>
          )}

          <div className="flex items-start gap-1.5">
            <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
            <span className="line-clamp-2">{item.eligibility}</span>
          </div>
        </div>

        {/* Why it fits */}
        {item.why_it_fits && (
          <p className="mt-3 rounded-xl bg-slate-50 px-3 py-2 text-xs italic text-slate-600 dark:bg-slate-800/70 dark:text-slate-300">
            {item.why_it_fits}
          </p>
        )}

        {/* Matched keyword chips */}
        {item.keyword_matches.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-1.5">
            {item.keyword_matches.slice(0, 5).map((kw) => (
              <span
                key={kw}
                className="rounded-md bg-indigo-50 px-2 py-0.5 text-[11px] font-medium text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300"
              >
                {kw}
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Footer CTA */}
      <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800">
        <a
          href={item.link}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-indigo-700 dark:bg-indigo-500 dark:hover:bg-indigo-600"
        >
          Apply / View
          <ExternalLink className="h-3.5 w-3.5" />
        </a>
      </div>
    </article>
  );
}
