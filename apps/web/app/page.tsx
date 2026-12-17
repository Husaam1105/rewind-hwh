import type { MemoryAssessment, SystemSnapshot } from "@rewind/contracts";

const API = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";
const SCENARIO = "s1-deployment-regression";

type Preview = {
  snapshot: SystemSnapshot;
  logs: string[];
  verdicts: (MemoryAssessment & { expected: string })[];
};

const VERDICT_STYLE: Record<string, string> = {
  trusted: "border-emerald-500/60 bg-emerald-500/10 text-emerald-300",
  supporting: "border-sky-500/60 bg-sky-500/10 text-sky-300",
  context_only: "border-amber-500/60 bg-amber-500/10 text-amber-300",
  quarantined: "border-rose-500/60 bg-rose-500/10 text-rose-300",
};

async function load(): Promise<Preview | null> {
  try {
    const res = await fetch(`${API}/api/sim/scenarios/${SCENARIO}/preview`, { cache: "no-store" });
    return res.ok ? ((await res.json()) as Preview) : null;
  } catch {
    return null;
  }
}

// Starter page: proves web → API → simulator + reliability wiring. Replace with the incident
// detail screen (blueprint section 22): timeline, Band activity, signals, verdicts, proposal.
export default async function Home() {
  const data = await load();
  return (
    <main className="mx-auto max-w-5xl p-8">
      <header className="mb-8">
        <h1 className="text-3xl font-semibold tracking-tight">REWIND</h1>
        <p className="text-zinc-400">Hindsight remembers how your systems failed. REWIND decides whether each memory is still safe to act on.</p>
      </header>

      {!data ? (
        <p className="rounded border border-zinc-800 p-4 text-zinc-400">
          API not reachable at {API}. Start it with <code className="text-zinc-200">pnpm dev:api</code>.
        </p>
      ) : (
        <div className="grid gap-6">
          <section>
            <h2 className="mb-2 text-sm uppercase tracking-wide text-zinc-500">
              Live signals · {data.snapshot.architectureRevision}
            </h2>
            <div className="flex flex-wrap gap-2">
              {data.snapshot.services.map((s) => (
                <span
                  key={s.name}
                  className={`rounded px-2 py-1 text-xs ${s.health === "healthy" ? "bg-zinc-800 text-zinc-300" : "bg-rose-500/20 text-rose-300"}`}
                >
                  {s.name} {s.version} · {s.health}
                </span>
              ))}
            </div>
            <pre className="mt-3 overflow-x-auto rounded bg-zinc-900 p-3 text-xs text-zinc-400">{data.logs.slice(0, 3).join("\n")}</pre>
          </section>

          <section>
            <h2 className="mb-2 text-sm uppercase tracking-wide text-zinc-500">Recalled memories and verdicts</h2>
            <div className="grid gap-3 md:grid-cols-3">
              {data.verdicts.map((v) => (
                <article key={v.documentId} className={`rounded border p-4 ${VERDICT_STYLE[v.verdict] ?? ""}`}>
                  <div className="text-xs opacity-80">{v.documentId}</div>
                  <div className="mt-1 text-lg font-medium">{v.verdict.replace("_", " ")}</div>
                  {v.score && <div className="text-xs opacity-80">score {v.score.final}</div>}
                  <ul className="mt-2 list-disc pl-4 text-xs text-zinc-300">
                    {(v.reasons.length ? v.reasons : ["all gates passed"]).map((r) => (
                      <li key={r}>{r}</li>
                    ))}
                  </ul>
                </article>
              ))}
            </div>
          </section>
        </div>
      )}
    </main>
  );
}
