import type { OpportunityCategory } from "@/config/sources";

export type OpportunityType =
  | "Internship"
  | "Hackathon"
  | "Competition"
  | "Scholarship"
  | "Fellowship"
  | "Open Source";

export type OpportunityMode =
  | "Online"
  | "In-person"
  | "Hybrid"
  | "Remote"
  | "Unknown";

export interface UnderstoodIntent {
  categories: OpportunityCategory[];
  keywords: string[];
  skills: string[];
  level: "1st year" | "2nd year" | "3rd year" | "final year" | "graduate";
  location_preference: string;
  search_queries: string[];
}

export interface OpportunityItem {
  title: string;
  organization: string;
  type: OpportunityType;
  mode: OpportunityMode;
  location: string;
  deadline_text: string;
  deadline_iso: string | null;
  eligibility: string;
  stipend_or_prize: string | null;
  link: string;
  evidence: string;
  keyword_matches: string[];
  fit_score: number;
  why_it_fits: string;
  source_name: string;
}

export type SourceStatus = "ok" | "thin" | "failed" | "unused";

export interface SourceReport {
  name: string;
  url: string;
  category: OpportunityCategory;
  jsHeavy: boolean;
  status: SourceStatus;
  chars: number;
  opportunitiesCount: number;
}

export type PipelineStep =
  | "understanding"
  | "searching"
  | "reading"
  | "matching"
  | "done";

export type RadarSSEEvent =
  | { type: "step"; step: PipelineStep; message: string }
  | { type: "understood"; data: UnderstoodIntent }
  | { type: "reading_page"; url: string; sourceName: string; status: "fetching" | "ok" | "thin" | "failed" }
  | {
      type: "result";
      opportunities: OpportunityItem[];
      sources: SourceReport[];
      stats: {
        searchResultsCount: number;
        pagesFetched: number;
        extractedRaw: number;
        droppedExpired: number;
      };
    }
  | { type: "error"; message: string };
