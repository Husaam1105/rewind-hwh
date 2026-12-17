"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { Button, Card, ErrorNote, StatusPill, fmtAction, timeOf } from "../components/ui";
import { get, post, type Incident, type ScenarioInfo } from "../lib/api";

export default function IncidentsPage() {
  const router = useRouter();
  const [scenarios, setScenarios] = useState<ScenarioInfo[]>([]);
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [startError, setStartError] = useState<string | null>(null);
  const [starting, setStarting] = useState<string | null>(null);

  const refresh = useCallback(() => {
    get<Incident[]>("/incidents").then(
      (list) => {
        setIncidents([...list].sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
        setError(null);
      },
      (e: Error) => setError(e.message),
    );
  }, []);

  useEffect(() => {
    get<ScenarioInfo[]>("/sim/scenarios").then(setScenarios, (e: Error) => setError(e.message));
    refresh();
    const t = setInterval(refresh, 3000);
    return () => clearInterval(t);
  }, [refresh]);

  async function start(id: string) {
    setStarting(id);
    setStartError(null);
    try {
      const inc = await post<Incident>("/incidents", { scenarioId: id });
      router.push(`/incidents/${inc.incidentId}`);
    } catch (e) {
      setStartError((e as Error).message);
      setStarting(null);
    }
  }

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-semibold">Incidents</h1>
        <p className="mt-1 max-w-3xl text-sm text-zinc-400">
          Fire an alert on the simulated shop. Four agents investigate, recall past incidents from memory, check each memory against the system as it is
          today, and propose one action for a human to approve.
        </p>
      </header>
      <ErrorNote error={error} />
      <ErrorNote error={startError} />
      <Card title="Fire an alert">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {scenarios.map((s) => (
            <button
              key={s.id}
              onClick={() => start(s.id)}
              disabled={starting !== null}
              className="group rounded-md border border-zinc-800 bg-zinc-950 p-3 text-left transition hover:border-zinc-600 disabled:opacity-50"
            >
              <div className="flex items-start justify-between gap-2">
                <span className="font-medium text-zinc-100">{s.title}</span>
                <span className="shrink-0 font-mono text-[10px] text-zinc-500">{s.architectureRevision}</span>
              </div>
              <p className="mt-1 text-xs text-zinc-500">
                {s.seedMemories.length} planted memories · {s.services.length} services
              </p>
              <span className="mt-2 inline-block text-xs text-emerald-400 opacity-0 transition group-hover:opacity-100">{starting === s.id ? "Opening…" : "Start incident →"}</span>
            </button>
          ))}
        </div>
      </Card>
      <Card title={`Recent incidents (${incidents.length})`}>
        {incidents.length === 0 ? (
          <p className="text-sm text-zinc-500">No incidents yet. Fire an alert above.</p>
        ) : (
          <table className="w-full text-sm">
            <thead className="text-left text-xs uppercase tracking-wide text-zinc-500">
              <tr>
                <th className="pb-2 font-medium">Incident</th>
                <th className="pb-2 font-medium">Status</th>
                <th className="pb-2 font-medium">Proposal</th>
                <th className="pb-2 font-medium">Opened</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-800">
              {incidents.map((i) => (
                <tr key={i.incidentId} className="hover:bg-zinc-900">
                  <td className="py-2">
                    <Link href={`/incidents/${i.incidentId}`} className="hover:underline">
                      <span className="font-mono text-xs text-zinc-500">{i.incidentId}</span> {i.title}
                    </Link>
                  </td>
                  <td className="py-2">
                    <StatusPill status={i.status} />
                  </td>
                  <td className="py-2 font-mono text-xs text-zinc-300">{fmtAction(i.proposal?.action)}</td>
                  <td className="py-2 text-xs text-zinc-500">{timeOf(i.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  );
}
