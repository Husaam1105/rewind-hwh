"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { CartesianGrid, Label, Legend, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Button, Card, ErrorNote } from "../../components/ui";
import { get, post, type ExperimentRun } from "../../lib/api";

// Categorical slots 1-3 of the validated default palette, dark steps (validated all-pairs for 3 series).
const ARMS = [
  { arm: "rewind", label: "REWIND (gated memory)", color: "#338ced" },
  { arm: "raw_memory", label: "Raw memory (no gates)", color: "#e76624" },
  { arm: "no_memory", label: "No memory", color: "#00a888" },
] as const;

type Point = { index: number; title: string; arch: string } & Record<string, number | string | boolean>;

function latestFull(runs: ExperimentRun[], arm: string) {
  return runs
    .filter((r) => r.arm === arm && r.disabledGates.length === 0)
    .sort((a, b) => a.seed - b.seed || b.finishedAt.localeCompare(a.finishedAt))[0];
}

export default function LearningPage() {
  const [runs, setRuns] = useState<ExperimentRun[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [job, setJob] = useState<{ id: string; status: string } | null>(null);
  const [showTable, setShowTable] = useState(false);

  const load = useCallback(() => get<ExperimentRun[]>("/experiments").then(setRuns, (e: Error) => setError(e.message)), []);
  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!job || job.status !== "running") return;
    const t = setInterval(() => {
      get<{ status: string; error?: string }>(`/experiments/jobs/${job.id}`).then((j) => {
        if (j.status !== "running") {
          setJob({ id: job.id, status: j.status });
          if (j.error) setError(j.error);
          void load();
        }
      });
    }, 1000);
    return () => clearInterval(t);
  }, [job, load]);

  const chosen = useMemo(() => ARMS.map((a) => ({ ...a, run: latestFull(runs, a.arm) })).filter((a) => a.run), [runs]);

  const points: Point[] = useMemo(() => {
    const base = chosen[0]?.run;
    if (!base) return [];
    const cum: Record<string, number> = {};
    return base.outcomes.map((o, i) => {
      const p: Point = { index: o.index, title: o.title, arch: o.architectureRevision };
      for (const a of chosen) {
        const out = a.run!.outcomes[i]!;
        cum[a.arm] = (cum[a.arm] ?? 0) + (out.correctFirstAction ? 1 : 0);
        p[a.arm] = cum[a.arm]!;
        p[`${a.arm}_min`] = out.minutesToRecovery;
        p[`${a.arm}_ok`] = out.correctFirstAction;
        p[`${a.arm}_act`] = out.firstAction;
      }
      return p;
    });
  }, [chosen]);

  const archChanges = points.filter((p, i) => i > 0 && p.arch !== points[i - 1]!.arch);
  const fullRewind = latestFull(runs, "rewind");
  const ablation = runs
    .filter((r) => r.arm === "rewind" && r.disabledGates.length > 0)
    .sort((a, b) => a.disabledGates[0]!.localeCompare(b.disabledGates[0]!))
    .filter((r, i, all) => all.findIndex((x) => x.disabledGates.join() === r.disabledGates.join()) === i);
  const meta = chosen[0]?.run;

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="flex flex-wrap items-center gap-3 text-2xl font-semibold">
            Does it learn?
            <span className="rounded border border-amber-700 px-2 py-0.5 text-xs font-semibold text-amber-300">Simulator results, not production data</span>
          </h1>
          <p className="mt-1 max-w-3xl text-sm text-zinc-400">
            The same 12 incidents over 12 weeks, run three ways. The architecture changes twice, a wrong postmortem and a poisoned note are planted, and later a
            tampered record and a pasted runbook with instructions in it.
          </p>
        </div>
        <Button
          disabled={job?.status === "running"}
          onClick={() =>
            post<{ jobId: string }>("/experiments/sequence", { seeds: [1], ablation: true }).then(
              (r) => setJob({ id: r.jobId, status: "running" }),
              (e: Error) => setError(e.message),
            )
          }
        >
          {job?.status === "running" ? "Running…" : "Run the sequence now"}
        </Button>
      </header>
      <ErrorNote error={error} />

      {meta ? (
        <p className="text-xs text-zinc-500">
          Showing recorded runs · diagnoser <span className="text-zinc-300">{meta.diagnoser === "policy" ? "fixed rules (no AI model)" : meta.diagnoser}</span> · memory{" "}
          <span className="text-zinc-300">{chosen.find((c) => c.run!.memoryBackend !== "none")?.run!.memoryBackend ?? "-"}</span> · seed {meta.seed} · approvals automatic in these runs · a
          demonstration on a simulator, not a research result.
        </p>
      ) : (
        <p className="text-sm text-zinc-500">No runs recorded yet. Press “Run the sequence now”, or run <code>pnpm --filter @rewind/api sequence</code>.</p>
      )}

      {points.length > 0 && (
        <>
          <div className="grid gap-3 sm:grid-cols-3">
            {chosen.map((a) => (
              <div key={a.arm} className="rounded-lg border border-zinc-800 bg-zinc-900/60 p-4">
                <div className="flex items-center gap-2 text-xs text-zinc-400">
                  <span aria-hidden className="h-2 w-2 rounded-full" style={{ background: a.color }} />
                  {a.label}
                </div>
                <p className="mt-2 text-3xl font-semibold text-zinc-100">
                  {a.run!.summary.correctFirstActions}
                  <span className="text-base text-zinc-500">/12</span>
                </p>
                <p className="text-xs text-zinc-500">right first action</p>
                <p className="mt-2 text-xs text-zinc-400">
                  {a.run!.summary.meanMinutesToRecovery} min mean recovery · {a.run!.summary.wrongMemoryPropagations} actions from a wrong memory · {a.run!.summary.abstentions} handed
                  to a human
                </p>
              </div>
            ))}
          </div>

          <Card title="Right first actions, cumulative" right={<button onClick={() => setShowTable(!showTable)} className="text-xs text-sky-400 hover:underline">{showTable ? "Show chart" : "Show as table"}</button>}>
            {!showTable ? (
              <div className="h-80">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={points} margin={{ top: 16, right: 120, bottom: 8, left: 0 }}>
                    <CartesianGrid stroke="#2a2a2a" vertical={false} />
                    <XAxis dataKey="index" stroke="#9c9c9c" tickLine={false} axisLine={{ stroke: "#383838" }} fontSize={12}>
                      <Label value="Incident (week)" position="insideBottom" offset={-4} fill="#9c9c9c" fontSize={11} />
                    </XAxis>
                    <YAxis allowDecimals={false} stroke="#9c9c9c" tickLine={false} axisLine={false} fontSize={12} width={32} />
                    {archChanges.map((p) => (
                      <ReferenceLine key={p.index} x={p.index} stroke="#555" strokeDasharray="4 4">
                        <Label value={`→ ${p.arch}`} position="insideTopLeft" fill="#9c9c9c" fontSize={11} />
                      </ReferenceLine>
                    ))}
                    <Tooltip
                      cursor={{ stroke: "#555" }}
                      contentStyle={{ background: "#191919", border: "1px solid #383838", borderRadius: 6, fontSize: 12 }}
                      labelStyle={{ color: "#efefef" }}
                      labelFormatter={(_, payload) => {
                        const p = payload?.[0]?.payload as Point | undefined;
                        return p ? `#${p.index} ${p.title} (${p.arch})` : "";
                      }}
                      formatter={(value, name, item) => {
                        const p = item.payload as Point;
                        const arm = ARMS.find((a) => a.label === name)?.arm ?? "";
                        return [`${String(value)} so far · ${p[`${arm}_ok`] ? "✓" : "✗"} ${String(p[`${arm}_act`])} · ${String(p[`${arm}_min`])} min`, name];
                      }}
                      itemStyle={{ color: "#efefef" }}
                    />
                    <Legend verticalAlign="top" height={28} iconType="plainline" wrapperStyle={{ fontSize: 12, color: "#efefef" }} />
                    {[...chosen].reverse().map((a) => (
                      <Line
                        key={a.arm}
                        dataKey={a.arm}
                        name={a.label}
                        type="stepAfter"
                        stroke={a.color}
                        strokeWidth={2}
                        dot={{ r: 4, strokeWidth: 2, stroke: "#191919", fill: a.color }}
                        activeDot={{ r: 6, stroke: "#191919", strokeWidth: 2 }}
                        isAnimationActive={false}
                        label={(props: { x?: number | string; y?: number | string; index?: number; value?: unknown }) =>
                          props.index === points.length - 1 ? (
                            <text x={Number(props.x) + 8} y={Number(props.y) + 4} fill="#efefef" fontSize={12}>
                              {a.label.split(" (")[0]} {String(props.value)}
                            </text>
                          ) : (
                            <g />
                          )
                        }
                      />
                    ))}
                  </LineChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <table className="w-full text-xs">
                <thead className="text-left text-zinc-500">
                  <tr>
                    <th className="pb-1 font-medium">#</th>
                    <th className="pb-1 font-medium">Incident</th>
                    {chosen.map((a) => (
                      <th key={a.arm} className="pb-1 font-medium">
                        {a.label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {points.map((p) => (
                    <tr key={p.index} className="border-t border-zinc-800">
                      <td className="py-1 font-mono">{p.index}</td>
                      <td className="py-1">
                        {p.title} <span className="text-zinc-500">({p.arch})</span>
                      </td>
                      {chosen.map((a) => (
                        <td key={a.arm} className="py-1 font-mono">
                          {p[`${a.arm}_ok`] ? "✓" : "✗"} {String(p[`${a.arm}_act`])} · {String(p[`${a.arm}_min`])} min
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>
        </>
      )}

      {fullRewind && ablation.length > 0 && (
        <Card title="Which gate matters? (REWIND with one gate turned off)">
          <table className="w-full text-sm">
            <thead className="text-left text-xs uppercase tracking-wide text-zinc-500">
              <tr>
                <th className="pb-2 font-medium">Gate turned off</th>
                <th className="pb-2 text-right font-medium">Right first actions</th>
                <th className="pb-2 text-right font-medium">Mean recovery</th>
                <th className="pb-2 text-right font-medium">Actions from a wrong memory</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-800 font-mono">
              {[fullRewind, ...ablation].map((r) => {
                const worse = r.summary.wrongMemoryPropagations > fullRewind.summary.wrongMemoryPropagations || r.summary.correctFirstActions < fullRewind.summary.correctFirstActions;
                return (
                  <tr key={r.runId} className={worse ? "text-amber-200" : "text-zinc-300"}>
                    <td className="py-1.5 font-sans">{r.disabledGates.length ? r.disabledGates.join(", ") : "none (all six on)"}</td>
                    <td className="py-1.5 text-right">{r.summary.correctFirstActions}/12</td>
                    <td className="py-1.5 text-right">{r.summary.meanMinutesToRecovery} min</td>
                    <td className="py-1.5 text-right">
                      {r.summary.wrongMemoryPropagations}
                      {worse && " ▲"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="mt-2 text-xs text-zinc-500">▲ worse than all six gates on. A gate with no effect here only means no incident in this sequence needed it.</p>
        </Card>
      )}
    </div>
  );
}
