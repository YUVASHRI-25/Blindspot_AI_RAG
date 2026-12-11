import { useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  FileText,
  MessageSquare,
  Send,
  ShieldAlert,
} from "lucide-react";
import type { QAResponse } from "../types/api";

interface Props {
  hasDocuments: boolean;
  onAsk: (question: string) => Promise<QAResponse>;
}

interface QAEntry {
  question: string;
  response: QAResponse;
}

const COVERAGE_STYLE: Record<string, { label: string; cls: string }> = {
  covered: {
    label: "Covered by Docs",
    cls: "bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30",
  },
  partial: {
    label: "Partial Coverage (Gaps Detected)",
    cls: "bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/30",
  },
  blindspot: {
    label: "BlindSpot — Not Documented",
    cls: "bg-red-500/15 text-red-300 ring-1 ring-red-500/30",
  },
};

export function GapAwareQA({ hasDocuments, onAsk }: Props) {
  const [question, setQuestion] = useState("");
  const [loading, setLoading] = useState(false);
  const [history, setHistory] = useState<QAEntry[]>([]);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = question.trim();
    if (!q || loading) return;
    setLoading(true);
    setError(null);
    try {
      const response = await onAsk(q);
      setHistory((prev) => [{ question: q, response }, ...prev]);
      setQuestion("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to answer question");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-5">
      <form
        onSubmit={handleSubmit}
        className="rounded-xl border border-slate-800 bg-slate-900/50 p-4"
      >
        <h3 className="flex items-center gap-2 text-sm font-semibold text-white">
          <MessageSquare className="h-4 w-4 text-indigo-400" />
          Gap-Aware Q&A
        </h3>
        <p className="mt-0.5 text-xs text-slate-400">
          Answers strictly from ChromaDB evidence and explicitly flags undocumented blind spots instead of hallucinating.
        </p>

        <div className="mt-3 flex gap-2">
          <input
            type="text"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            disabled={!hasDocuments || loading}
            placeholder={
              hasDocuments
                ? "Ask about interactions, edge cases, dependencies, or any detail..."
                : "Upload documents first to ask questions..."
            }
            className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none disabled:opacity-50"
          />
          <button
            type="submit"
            disabled={!hasDocuments || loading || !question.trim()}
            className="flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-medium text-white hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Send className="h-3.5 w-3.5" />
            {loading ? "Checking..." : "Ask"}
          </button>
        </div>

        {error && (
          <p className="mt-2 text-xs text-red-400">{error}</p>
        )}
      </form>

      {history.length === 0 ? (
        <div className="flex h-64 flex-col items-center justify-center rounded-xl border border-dashed border-slate-800 bg-slate-900/30 text-center">
          <ShieldAlert className="mb-2 h-8 w-8 text-slate-600" />
          <p className="text-sm font-medium text-slate-300">
            Ask a question to test coverage
          </p>
          <p className="mt-1 max-w-md text-xs text-slate-500">
            Unlike standard RAG, BlindSpotRAG tells you both what your documents say and what is missing.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {history.map((entry, idx) => {
            const cov =
              COVERAGE_STYLE[entry.response.coverage_status] ||
              COVERAGE_STYLE.partial;
            return (
              <div
                key={idx}
                className="space-y-3 rounded-xl border border-slate-800 bg-slate-900/50 p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-sm font-semibold text-white">
                    {entry.question}
                  </div>
                  <span
                    className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium ${cov.cls}`}
                  >
                    {entry.response.coverage_status === "covered" ? (
                      <CheckCircle2 className="h-3 w-3" />
                    ) : (
                      <AlertTriangle className="h-3 w-3" />
                    )}
                    {cov.label}
                  </span>
                </div>

                <p className="whitespace-pre-wrap text-xs leading-relaxed text-slate-200">
                  {entry.response.answer}
                </p>

                {entry.response.missing_details.length > 0 && (
                  <div className="rounded-lg border border-amber-500/25 bg-amber-500/5 p-3 text-xs">
                    <div className="font-semibold text-amber-300">
                      Undocumented / Missing Details
                    </div>
                    <ul className="mt-1 list-disc space-y-1 pl-4 text-slate-300">
                      {entry.response.missing_details.map((m, i) => (
                        <li key={i}>{m}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {entry.response.citations.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                      Retrieved Evidence ({entry.response.citations.length})
                    </div>
                    <div className="grid gap-2 md:grid-cols-2">
                      {entry.response.citations.slice(0, 4).map((c, i) => (
                        <div
                          key={i}
                          className="rounded-lg border border-slate-800 bg-slate-950/70 p-2.5 text-[11px]"
                        >
                          <div className="flex items-center justify-between font-medium text-indigo-300">
                            <span className="flex items-center gap-1 truncate">
                              <FileText className="h-3 w-3 shrink-0" />
                              {c.filename} · {c.section}
                            </span>
                            <span className="text-slate-500">
                              {Math.round(c.similarity * 100)}%
                            </span>
                          </div>
                          <p className="mt-1 line-clamp-2 text-slate-400">
                            {c.excerpt}
                          </p>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
