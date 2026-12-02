"use client";

import { useState } from "react";
import { ChevronDown, ChevronUp, Database } from "lucide-react";
import type { SourceReport, SourceStatus } from "@/lib/types";
import { TRUSTED_SOURCES } from "@/config/sources";

const STATUS_DOT: Record<SourceStatus, string> = {
  ok: "bg-emerald-500",
  thin: "bg-amber-500",
  failed: "bg-red-500",
  unused: "bg-slate-300 dark:bg-slate-600",
};

const STATUS_LABEL: Record<SourceStatus, string> = {
  ok: "OK",
  thin: "Thin",
  failed: "Failed",
  unused: "Not used",
};

export function SourcesPanel({ sources }: { sources: SourceReport[] }) {
  const [open, setOpen] = useState(false);

  const list: SourceReport[] =
    sources.length > 0
      ? sources
      : TRUSTED_SOURCES.map((s) => ({
          name: s.name,
          url: s.url,
          category: s.category,
          jsHeavy: s.jsHeavy,
          status: "unused" as SourceStatus,
          chars: 0,
          opportunitiesCount: 0,
        }));

  const activeCount = list.filter((s) => s.status !== "unused").length;

  return (
    <section className="rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between px-5 py-4 text-left"
      >
        <div className="flex items-center gap-2.5">
          <Database className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
          <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Trusted Sources ({list.length})
          </span>
          {sources.length > 0 && (
            <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs text-slate-600 dark:bg-slate-800 dark:text-slate-300">
              {activeCount} checked
            </span>
          )}
        </div>
        {open ? (
          <ChevronUp className="h-4 w-4 text-slate-500" />
        ) : (
          <ChevronDown className="h-4 w-4 text-slate-500" />
        )}
      </button>

      {open && (
        <div className="border-t border-slate-100 px-5 py-4 dark:border-slate-800">
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {list.map((src) => (
              <a
                key={src.name}
                href={src.url}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center justify-between rounded-xl border border-slate-100 bg-slate-50/70 px-3 py-2 text-xs transition hover:border-indigo-200 dark:border-slate-800 dark:bg-slate-800/50 dark:hover:border-indigo-800"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className={`h-2.5 w-2.5 shrink-0 rounded-full ${STATUS_DOT[src.status]}`}
                    title={STATUS_LABEL[src.status]}
                  />
                  <div className="min-w-0">
                    <div className="truncate font-medium text-slate-800 dark:text-slate-200">
                      {src.name}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      {src.category} • {STATUS_LABEL[src.status]}
                    </div>
                  </div>
                </div>
                <span className="ml-2 shrink-0 rounded-md bg-white px-2 py-0.5 font-semibold text-slate-700 shadow-xs dark:bg-slate-900 dark:text-slate-200">
                  {src.opportunitiesCount}
                </span>
              </a>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
