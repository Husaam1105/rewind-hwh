"use client";
import { useEffect, useState } from "react";
import { Button, Card, ErrorNote, Mono, VerdictBadge, fmtAction } from "../../components/ui";
import { get, post, type FaultInfo, type ScenarioInfo, type SequenceStepInfo } from "../../lib/api";

export default function SimulatorPage() {
  const [scenarios, setScenarios] = useState<ScenarioInfo[]>([]);
  const [faults, setFaults] = useState<FaultInfo[]>([]);
  const [sequence, setSequence] = useState<SequenceStepInfo[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    Promise.all([get<ScenarioInfo[]>("/sim/scenarios"), get<FaultInfo[]>("/sim/faults"), get<SequenceStepInfo[]>("/sim/sequence")]).then(
      ([s, f, q]) => {
        setScenarios(s);
        setFaults(f);
        setSequence(q);
      },
      (e: Error) => setError(e.message),
    );
  }, []);

  async function run(label: string, fn: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      const r = await fn();
      setMsg(`${label}: ${JSON.stringify(r)}`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-semibold">Simulator</h1>
        <p className="mt-1 max-w-3xl text-sm text-zinc-400">
          A small simulated shop (gateway, checkout, payments, orders, Redis, database, queue). Faults, logs and metrics are deterministic for a seed, so every run
          can be replayed. Nothing here touches a real system.
        </p>
      </header>
      <ErrorNote error={error} />
      <div className="flex flex-wrap items-center gap-2">
        <Button disabled={busy} onClick={() => run("Seeded", () => post("/sim/seed"))}>
          Seed memory (scenarios + postmortems)
        </Button>
        <Button disabled={busy} variant="ghost" onClick={() => run("Reset", () => post("/sim/reset"))}>
          Reset live simulations
        </Button>
        {msg && <span className="font-mono text-xs text-zinc-400">{msg}</span>}
      </div>

      <Card title="Scenarios">
        <div className="grid gap-4 md:grid-cols-2">
          {scenarios.map((s) => (
            <div key={s.id} className="rounded-md border border-zinc-800 p-3">
              <div className="flex items-baseline justify-between gap-2">
                <h3 className="font-medium">{s.title}</h3>
                <span className="font-mono text-[10px] text-zinc-500">{s.architectureRevision}</span>
              </div>
              <p className="mt-1 text-xs text-zinc-500">
                Correct fix: <Mono>{fmtAction(s.fix)}</Mono>
              </p>
              <ul className="mt-2 space-y-1">
                {s.seedMemories.map((m) => (
                  <li key={m.documentId} className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-mono text-zinc-400">{m.documentId}</span>
                    <span className="flex items-center gap-1 text-zinc-500">
                      {m.provenance.replace("_", " ")} · should be <VerdictBadge verdict={m.expectedVerdict} />
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </Card>

      <Card title="Faults a judge can inject into a live incident">
        <ul className="grid gap-2 sm:grid-cols-3">
          {faults.map((f) => (
            <li key={f.id} className="rounded-md border border-zinc-800 p-2 text-xs">
              <span className="font-mono text-zinc-200">{f.id}</span>
              <p className="text-zinc-500">
                {f.service}: {f.condition}
              </p>
            </li>
          ))}
        </ul>
        <p className="mt-2 text-xs text-zinc-500">Injecting a fault bumps the system&apos;s state version, so any pending approval becomes void and the agents look again.</p>
      </Card>

      <Card title="Learning sequence (12 incidents over 12 weeks)">
        <table className="w-full text-sm">
          <thead className="text-left text-xs uppercase tracking-wide text-zinc-500">
            <tr>
              <th className="pb-2 font-medium">#</th>
              <th className="pb-2 font-medium">Incident</th>
              <th className="pb-2 font-medium">Architecture</th>
              <th className="pb-2 font-medium">What changes</th>
              <th className="pb-2 font-medium">Memories planted</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-800">
            {sequence.map((s) => (
              <tr key={s.index}>
                <td className="py-1.5 font-mono text-xs text-zinc-500">{s.index}</td>
                <td className="py-1.5">{s.title}</td>
                <td className="py-1.5 font-mono text-xs">{s.architectureRevision}</td>
                <td className="py-1.5 text-xs text-zinc-400">{s.note}</td>
                <td className="py-1.5 font-mono text-[11px] text-zinc-500">{s.planted.join(", ") || "-"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </div>
  );
}
