"use client";
import type { MemoryAssessment } from "@rewind/contracts";
import { VerdictBadge } from "./ui";

const PARTS: { key: "E" | "C" | "H" | "P" | "F"; label: string; weight: number }[] = [
  { key: "E", label: "Evidence match", weight: 0.35 },
  { key: "C", label: "Compatibility", weight: 0.35 },
  { key: "H", label: "Outcome history", weight: 0.15 },
  { key: "P", label: "Provenance", weight: 0.1 },
  { key: "F", label: "Freshness", weight: 0.05 },
];

/** One memory's verdict: the six gates, then the score parts (each bar labelled with its value). */
export function AssessmentDetail({ a, compact = false }: { a: MemoryAssessment; compact?: boolean }) {
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <VerdictBadge verdict={a.verdict} />
        {a.score && (
          <span className="font-mono text-xs text-zinc-300">
            score {a.score.final.toFixed(2)}
            {a.score.capped && <span className="text-amber-300"> (capped from {a.score.raw.toFixed(2)})</span>}
          </span>
        )}
      </div>
      <ul className="flex flex-wrap gap-1">
        {a.gates.map((g) => (
          <li key={g.gate} title={g.reason} className={`rounded px-1.5 py-0.5 text-[11px] ${g.passed ? "bg-zinc-800 text-zinc-300" : "bg-rose-950 text-rose-200 ring-1 ring-rose-700"}`}>
            {g.passed ? "✓" : "✗"} {g.gate}
          </li>
        ))}
      </ul>
      {!compact && a.score && (
        <dl className="grid grid-cols-[7.5rem_1fr_2.5rem] items-center gap-x-2 gap-y-1 text-[11px]">
          {PARTS.map((p) => (
            <div key={p.key} className="contents">
              <dt className="text-zinc-400">
                {p.label} <span className="text-zinc-500">×{p.weight}</span>
              </dt>
              <dd className="h-1.5 overflow-hidden rounded-full bg-zinc-800">
                <div className="h-full rounded-full bg-[#338ced]" style={{ width: `${Math.round(a.score![p.key] * 100)}%` }} />
              </dd>
              <dd className="text-right font-mono text-zinc-300">{a.score![p.key].toFixed(2)}</dd>
            </div>
          ))}
        </dl>
      )}
      {a.reasons.length > 0 && (
        <ul className="list-disc space-y-0.5 pl-4 text-[12px] text-zinc-400">
          {a.reasons.slice(0, compact ? 2 : 6).map((r, i) => (
            <li key={i}>{r}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
