import { useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Play,
  Radar,
  ShieldAlert,
  Sparkles,
  XCircle,
} from "lucide-react";
import type { BlindSpotItem } from "../types/api";

interface Props {
  blindspots: BlindSpotItem[];
  analyzing: boolean;
  hasDocuments: boolean;
  exportUrl: string;
  onRunAnalysis: () => void;
  onUpdateStatus: (
    id: string,
    status: "open" | "resolved" | "dismissed"
  ) => void;
}

const SEVERITY_BADGE: Record<string, string> = {
  critical: "bg-red-500/15 text-red-300 ring-1 ring-red-500/40",
  high: "bg-orange-500/15 text-orange-300 ring-1 ring-orange-500/40",
  medium: "bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/40",
  low: "bg-slate-700/60 text-slate-300 ring-1 ring-slate-600",
};

export function BlindSpotExplorer({
  blindspots,
  analyzing,
  hasDocuments,
  exportUrl,
  onRunAnalysis,
  onUpdateStatus,
}: Props) {
  const [severityFilter, setSeverityFilter] = useState<string>("all");
  const [statusFilter, setStatusFilter] = useState<string>("all");

  const filtered = useMemo(() => {
    return blindspots.filter((b) => {
      if (severityFilter !== "all" && b.severity !== severityFilter) return false;
      if (statusFilter !== "all" && b.status !== statusFilter) return false;
      return true;
    });
  }, [blindspots, severityFilter, statusFilter]);

  return (
    <div className="space-y-5">
      {/* Header & Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-900/50 p-4">
        <div>
          <h3 className="flex items-center gap-2 text-sm font-semibold text-white">
            <Radar className="h-4 w-4 text-indigo-400" />
            Confidence-Aware BlindSpot Explorer
          </h3>
          <p className="mt-0.5 text-xs text-slate-400">
            Verified knowledge gaps checked against ChromaDB via targeted retrieval
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {blindspots.length > 0 && (
            <a
              href={exportUrl}
              target="_blank"
              rel="noreferrer"
              className="flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800"
            >
              <Download className="h-3.5 w-3.5" />
              Export Audit (.md)
            </a>
          )}
          <button
            onClick={onRunAnalysis}
            disabled={analyzing || !hasDocuments}
            className="flex items-center gap-2 rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-medium text-white transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {analyzing ? (
              <>
                <Sparkles className="h-3.5 w-3.5 animate-spin" />
                Discovering Gaps...
              </>
            ) : (
              <>
                <Play className="h-3.5 w-3.5" />
                Run BlindSpot Analysis
              </>
            )}
          </button>
        </div>
      </div>

      {/* Filters */}
      {blindspots.length > 0 && (
        <div className="flex flex-wrap items-center gap-3 text-xs">
          <select
            value={severityFilter}
            onChange={(e) => setSeverityFilter(e.target.value)}
            className="rounded-lg border border-slate-800 bg-slate-900 px-3 py-1.5 text-slate-200 focus:border-indigo-500 focus:outline-none"
          >
            <option value="all">All Severities</option>
            <option value="critical">Critical</option>
            <option value="high">High</option>
            <option value="medium">Medium</option>
            <option value="low">Low</option>
          </select>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="rounded-lg border border-slate-800 bg-slate-900 px-3 py-1.5 text-slate-200 focus:border-indigo-500 focus:outline-none"
          >
            <option value="all">All Statuses</option>
            <option value="open">Open</option>
            <option value="resolved">Resolved</option>
            <option value="dismissed">Dismissed</option>
          </select>

          <span className="text-slate-400">
            Showing {filtered.length} of {blindspots.length} blind spots
          </span>
        </div>
      )}

      {/* List */}
      {blindspots.length === 0 ? (
        <div className="flex h-72 flex-col items-center justify-center rounded-xl border border-dashed border-slate-800 bg-slate-900/30 text-center">
          <ShieldAlert className="mb-2 h-9 w-9 text-slate-600" />
          <p className="text-sm font-medium text-slate-300">
            No blind spots analyzed yet
          </p>
          <p className="mt-1 max-w-md text-xs text-slate-500">
            Run <strong>BlindSpot Analysis</strong> to generate gap hypotheses, verify them with targeted ChromaDB retrieval, and score confidence.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {filtered.map((gap) => {
            const pct = Math.round(gap.confidence * 100);
            return (
              <div
                key={gap.id}
                className="rounded-xl border border-slate-800 bg-slate-900/50 p-4 transition hover:border-slate-700"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
                          SEVERITY_BADGE[gap.severity] || SEVERITY_BADGE.medium
                        }`}
                      >
                        {gap.severity}
                      </span>
                      <span className="rounded bg-slate-800 px-2 py-0.5 font-mono text-[10px] text-slate-300">
                        {gap.gap_type}
                      </span>
                      <span className="text-[11px] font-medium text-indigo-300">
                        {pct}% confidence
                      </span>
                    </div>
                    <h4 className="text-sm font-semibold text-white">
                      {gap.title}
                    </h4>
                  </div>

                  {/* Status Actions */}
                  <div className="flex items-center gap-1.5 text-xs">
                    <button
                      onClick={() => onUpdateStatus(gap.id, "resolved")}
                      className={`flex items-center gap-1 rounded px-2 py-1 ${
                        gap.status === "resolved"
                          ? "bg-emerald-500/20 text-emerald-300"
                          : "text-slate-400 hover:bg-slate-800 hover:text-emerald-300"
                      }`}
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Resolved
                    </button>
                    <button
                      onClick={() => onUpdateStatus(gap.id, "dismissed")}
                      className={`flex items-center gap-1 rounded px-2 py-1 ${
                        gap.status === "dismissed"
                          ? "bg-slate-700 text-slate-200"
                          : "text-slate-400 hover:bg-slate-800 hover:text-slate-200"
                      }`}
                    >
                      <XCircle className="h-3.5 w-3.5" />
                      Dismiss
                    </button>
                  </div>
                </div>

                {/* Confidence bar */}
                <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                  <div
                    className="h-full rounded-full bg-indigo-500"
                    style={{ width: `${pct}%` }}
                  />
                </div>

                <div className="mt-3 grid gap-3 text-xs md:grid-cols-2">
                  <div className="rounded-lg border border-slate-800/80 bg-slate-950/60 p-3">
                    <div className="font-medium text-slate-400">
                      Verification Question
                    </div>
                    <p className="mt-1 text-slate-200">{gap.question}</p>
                    <div className="mt-2 font-medium text-slate-400">
                      What Docs Currently Say
                    </div>
                    <p className="mt-1 text-slate-300">
                      {gap.evidence_found || "No direct coverage found."}
                    </p>
                  </div>

                  <div className="rounded-lg border border-amber-500/20 bg-amber-500/5 p-3">
                    <div className="flex items-center gap-1.5 font-medium text-amber-300">
                      <AlertTriangle className="h-3.5 w-3.5" />
                      Missing Knowledge
                    </div>
                    <p className="mt-1 text-slate-200">{gap.missing_aspect}</p>
                    <div className="mt-2 font-medium text-emerald-300">
                      Recommended Action
                    </div>
                    <p className="mt-1 text-slate-300">{gap.suggested_action}</p>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
