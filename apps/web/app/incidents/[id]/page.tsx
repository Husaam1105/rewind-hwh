"use client";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { AssessmentDetail } from "../../../components/assessment";
import { Button, Card, ErrorNote, Mono, StatusPill, VerdictBadge, fmtAction, timeOf } from "../../../components/ui";
import { API, get, post, type FaultInfo, type Incident, type IncidentEvent, type Signals } from "../../../lib/api";

const AGENT_STYLE: Record<string, string> = {
  commander: "text-violet-300",
  investigator: "text-sky-300",
  diagnosis: "text-amber-300",
  resolution: "text-emerald-300",
};

const ACTIONS = ["rollback_deployment", "restart_service", "scale_service", "set_config"];

/** A short label for the outcomes that are easy to misread in the timeline. */
function outcomeTag(e: IncidentEvent): { text: string; style: string } | null {
  const d = (e.data ?? {}) as { problem?: string; manual?: boolean; verification?: { recovered?: boolean } };
  if (e.type === "approval.voided") return { text: d.problem?.includes("expired") ? "expired" : "voided", style: "border-amber-700 text-amber-300" };
  if (e.type === "action.executed" && d.manual) return { text: "manual fix", style: "border-sky-700 text-sky-300" };
  if (e.type === "verification.done" && d.verification?.recovered === false) return { text: "not recovered", style: "border-rose-700 text-rose-300" };
  return null;
}

export default function IncidentPage() {
  const { id } = useParams<{ id: string }>();
  const [incident, setIncident] = useState<Incident | null>(null);
  const [events, setEvents] = useState<IncidentEvent[]>([]);
  const [signals, setSignals] = useState<Signals | null>(null);
  const [faults, setFaults] = useState<FaultInfo[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [connected, setConnected] = useState(true);
  const [busy, setBusy] = useState(false);
  const [rejectReason, setRejectReason] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [fix, setFix] = useState({ action: "scale_service", target: "", params: "" });
  const timelineEnd = useRef<HTMLDivElement>(null);

  const reload = useCallback(() => {
    get<Incident>(`/incidents/${id}`).then(setIncident, (e: Error) => setError(e.message));
    get<Signals>(`/incidents/${id}/signals`).then(setSignals, () => undefined);
  }, [id]);

  useEffect(() => {
    reload();
    get<FaultInfo[]>("/sim/faults").then(setFaults, () => undefined);
    const es = new EventSource(`${API}/api/incidents/${id}/stream`);
    const seen = new Set<string>();
    es.addEventListener("incident-event", (m) => {
      const e = JSON.parse((m as MessageEvent<string>).data) as IncidentEvent;
      if (seen.has(e.eventId)) return;
      seen.add(e.eventId);
      setEvents((prev) => [...prev, e].sort((a, b) => a.seq - b.seq));
      reload();
    });
    es.onopen = () => setConnected(true);
    es.onerror = () => setConnected(false); // EventSource reconnects by itself; replayed events are de-duplicated by id
    return () => es.close();
  }, [id, reload]);

  useEffect(() => {
    // braces matter: newer browsers return a Promise from scrollIntoView, which React would call as a cleanup
    timelineEnd.current?.scrollIntoView({ block: "nearest" });
  }, [events.length]);

  async function act(fn: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await fn();
      reload();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const p = incident?.proposal;
  const decide = (decision: "approve" | "reject") =>
    act(() =>
      post(`/proposals/${p!.proposalId}/decision`, {
        decision,
        proposalHash: p!.proposalHash,
        stateVersion: p!.stateVersion,
        reason: decision === "reject" ? rejectReason || "rejected in the web UI" : undefined,
      }),
    );

  if (!incident) {
    return (
      <div className="space-y-4">
        <ErrorNote error={error} />
        {!error && <p className="text-sm text-zinc-500">Loading {id}…</p>}
      </div>
    );
  }

  const recalledById = new Map(incident.recalled.map((r) => [r.documentId, r]));
  const sel = incident.assessments.find((a) => a.documentId === selected) ?? incident.assessments[0];
  const services = signals?.snapshot?.services ?? [];
  const metricsBy = new Map((signals?.metrics ?? []).map((m) => [m.service, m]));

  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-center gap-3">
        <Link href="/" className="text-sm text-zinc-500 hover:text-zinc-300">
          ← Incidents
        </Link>
        <h1 className="text-xl font-semibold">{incident.title}</h1>
        <StatusPill status={incident.status} />
        <span className="rounded bg-rose-950 px-2 py-0.5 text-xs font-semibold text-rose-200">{incident.severity}</span>
        <span className="font-mono text-xs text-zinc-500">{incident.incidentId}</span>
        <span className="ml-auto text-xs text-zinc-500">
          {incident.bandRoomId ? (
            <>
              Band room <Mono>{incident.bandRoomId}</Mono>: approve there or here
            </>
          ) : (
            "War room: local timeline (Band not configured)"
          )}
        </span>
      </header>
      <ErrorNote error={error} />

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
        {/* Left: what the agents said, in order */}
        <Card title="War room timeline" right={<span className="text-[11px] text-zinc-500">{events.length} events · {connected ? "live" : <span className="text-amber-300">reconnecting…</span>}</span>} className="lg:sticky lg:top-16 lg:self-start">
          <ol className="max-h-[70vh] space-y-2.5 overflow-y-auto pr-1 text-sm">
            {events.map((e) => {
              const tag = outcomeTag(e);
              return (
              <li key={e.eventId} className="grid grid-cols-[4.5rem_1fr] gap-2">
                <span className="pt-0.5 font-mono text-[11px] text-zinc-600">{timeOf(e.at)}</span>
                <div>
                  <span className={`text-[11px] font-semibold uppercase tracking-wide ${AGENT_STYLE[e.agent ?? ""] ?? "text-zinc-500"}`}>{e.agent ?? e.type.split(".")[0]}</span>
                  {tag && <span className={`ml-2 rounded border px-1 text-[10px] font-semibold uppercase ${tag.style}`}>{tag.text}</span>}
                  <p className={`whitespace-pre-wrap leading-snug ${e.type === "error" ? "text-rose-300" : e.type === "status.changed" ? "text-zinc-500" : "text-zinc-200"}`}>{e.message}</p>
                </div>
              </li>
              );
            })}
            <div ref={timelineEnd} />
          </ol>
        </Card>

        <div className="space-y-5">
          {/* Decision first: it is what the engineer is here for */}
          {p && incident.status === "AWAITING_APPROVAL" && (
            <Card title={`Proposal ${p.proposalId} · awaiting approval`} className="border-amber-700/60">
              <p className="font-mono text-base text-zinc-100">{fmtAction(p.action)}</p>
              <p className="mt-2 text-sm text-zinc-300">{p.diagnosis.rootCause}</p>
              <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1 text-xs sm:grid-cols-4">
                <dt className="text-zinc-500">Confidence</dt>
                <dd className="font-mono">{p.diagnosis.confidence.toFixed(2)}</dd>
                <dt className="text-zinc-500">Risk</dt>
                <dd className="font-mono">{p.diagnosis.riskLevel}</dd>
                <dt className="text-zinc-500">Follows memory</dt>
                <dd className="col-span-3 font-mono">{p.sourceMemoryId ?? "none (reasoned from evidence)"}</dd>
                <dt className="text-zinc-500">Rollback</dt>
                <dd className="col-span-3">{p.rollbackPlan}</dd>
                <dt className="text-zinc-500">Bound to</dt>
                <dd className="col-span-3 font-mono text-[11px] text-zinc-400">
                  state v{p.stateVersion} · hash {p.proposalHash.slice(0, 12)}… · expires {timeOf(p.expiresAt)}
                </dd>
              </dl>
              <div className="mt-4 flex flex-wrap items-center gap-2">
                <Button variant="primary" disabled={busy} onClick={() => decide("approve")}>
                  Approve and execute
                </Button>
                <input
                  value={rejectReason}
                  onChange={(e) => setRejectReason(e.target.value)}
                  placeholder="Reason for rejecting (optional)"
                  maxLength={500}
                  className="min-w-0 flex-1 rounded-md border border-zinc-700 bg-zinc-950 px-2 py-1.5 text-sm"
                />
                <Button variant="danger" disabled={busy} onClick={() => decide("reject")}>
                  Reject
                </Button>
              </div>
            </Card>
          )}

          {incident.status === "RESOLVED" && incident.verification && (
            <Card title="Resolved and learned" className="border-emerald-700/60">
              <p className="text-sm text-emerald-200">✓ {incident.verification.note}</p>
              {incident.learned && (
                <p className="mt-2 text-sm text-zinc-300">
                  New verified memory <Mono>{incident.learned.documentId}</Mono>: {incident.learned.summary}
                </p>
              )}
            </Card>
          )}

          {incident.status === "RETIRED" && (
            <Card title="Retired">
              <p className="text-sm text-zinc-300">{incident.abstention?.reason} The record stays readable, but it can no longer be approved or fixed.</p>
            </Card>
          )}

          {incident.status === "ESCALATED" && (
            <Card title="Escalated to the engineer" className="border-rose-700/60">
              <p className="text-sm text-zinc-200">{incident.abstention?.reason ?? "The agents did not find a safe action."}</p>
              {incident.abstention?.nextChecks?.length ? (
                <ul className="mt-2 list-disc pl-5 text-sm text-zinc-400">
                  {incident.abstention.nextChecks.map((c) => (
                    <li key={c}>{c}</li>
                  ))}
                </ul>
              ) : null}
              <form
                className="mt-4 space-y-2"
                onSubmit={(ev) => {
                  ev.preventDefault();
                  const parameters: Record<string, string | number> = {};
                  for (const kv of fix.params.split(",").map((s) => s.trim()).filter(Boolean)) {
                    const [k, v = ""] = kv.split("=");
                    parameters[k!.trim()] = v.trim() !== "" && !Number.isNaN(Number(v)) ? Number(v) : v.trim();
                  }
                  void act(() => post(`/incidents/${id}/manual-fix`, { action: fix.action, target: fix.target, parameters }));
                }}
              >
                <p className="text-xs text-zinc-500">Record the fix you applied. REWIND checks that it worked, then remembers it as a verified outcome.</p>
                <div className="flex flex-wrap gap-2">
                  <select value={fix.action} onChange={(e) => setFix({ ...fix, action: e.target.value })} className="rounded-md border border-zinc-700 bg-zinc-950 px-2 py-1.5 text-sm">
                    {ACTIONS.map((a) => (
                      <option key={a}>{a}</option>
                    ))}
                  </select>
                  <select value={fix.target} onChange={(e) => setFix({ ...fix, target: e.target.value })} className="rounded-md border border-zinc-700 bg-zinc-950 px-2 py-1.5 text-sm" required>
                    <option value="">target service…</option>
                    {services.map((s) => (
                      <option key={s.name}>{s.name}</option>
                    ))}
                  </select>
                  <input
                    value={fix.params}
                    onChange={(e) => setFix({ ...fix, params: e.target.value })}
                    placeholder="params, e.g. replicas=3"
                    className="min-w-0 flex-1 rounded-md border border-zinc-700 bg-zinc-950 px-2 py-1.5 font-mono text-sm"
                  />
                  <Button type="submit" disabled={busy}>
                    Record fix
                  </Button>
                </div>
              </form>
            </Card>
          )}

          {incident.status === "FAILED" || incident.status === "INVESTIGATING" || incident.status === "OPEN" ? (
            <p className="text-sm text-sky-300">Agents are working… the timeline updates live.</p>
          ) : null}

          <Card title={`Memory check (${incident.assessments.length} recalled)`} right={<span className="text-[11px] text-zinc-500">click a memory for its gates and score</span>}>
            {incident.assessments.length === 0 ? (
              <p className="text-sm text-zinc-500">Nothing recalled yet.</p>
            ) : (
              <div className="grid gap-4 md:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
                <ul className="space-y-1">
                  {incident.assessments.map((a) => {
                    const r = recalledById.get(a.documentId);
                    return (
                      <li key={a.documentId}>
                        <button
                          onClick={() => setSelected(a.documentId)}
                          className={`w-full rounded-md border px-2 py-1.5 text-left ${sel?.documentId === a.documentId ? "border-zinc-500 bg-zinc-800" : "border-transparent hover:bg-zinc-800/60"}`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate font-mono text-[11px] text-zinc-300">{a.documentId}</span>
                            <VerdictBadge verdict={a.verdict} />
                          </div>
                          {r && <p className="mt-0.5 line-clamp-1 text-[11px] text-zinc-500">{r.provenance.replace("_", " ")} · {r.content}</p>}
                        </button>
                      </li>
                    );
                  })}
                </ul>
                {sel && (
                  <div className="space-y-2 rounded-md bg-zinc-950 p-3">
                    <p className="text-sm text-zinc-200">{recalledById.get(sel.documentId)?.content}</p>
                    {recalledById.get(sel.documentId)?.sourceUrl && (
                      <a href={recalledById.get(sel.documentId)!.sourceUrl} target="_blank" rel="noreferrer noopener" className="text-xs text-sky-400 hover:underline">
                        Source: public postmortem ↗
                      </a>
                    )}
                    <AssessmentDetail a={sel} />
                  </div>
                )}
              </div>
            )}
          </Card>

          <Card title="Signals" right={signals?.snapshot && <span className="font-mono text-[11px] text-zinc-500">{signals.snapshot.architectureRevision} · state v{signals.snapshot.stateVersion} · minute {signals.minute}</span>}>
            {services.length === 0 ? (
              <p className="text-sm text-zinc-500">No live simulation for this incident (the API restarted or was reset).</p>
            ) : (
              <>
                <table className="w-full text-xs">
                  <thead className="text-left text-zinc-500">
                    <tr>
                      <th className="pb-1 font-medium">Service</th>
                      <th className="pb-1 font-medium">Health</th>
                      <th className="pb-1 text-right font-medium">Errors</th>
                      <th className="pb-1 text-right font-medium">p99</th>
                      <th className="pb-1 pl-3 font-medium">Version</th>
                    </tr>
                  </thead>
                  <tbody>
                    {services.map((s) => {
                      const m = metricsBy.get(s.name);
                      return (
                        <tr key={s.name} className="border-t border-zinc-800/70">
                          <td className="py-1 font-mono">{s.name}</td>
                          <td className={`py-1 ${s.health === "healthy" ? "text-zinc-400" : s.health === "down" ? "text-rose-300" : "text-amber-300"}`}>
                            {s.health === "healthy" ? "● healthy" : s.health === "down" ? "✗ down" : "▲ degraded"}
                            {s.conditions.length > 0 && <span className="text-zinc-500"> ({s.conditions.join(", ")})</span>}
                          </td>
                          <td className="py-1 text-right font-mono">{m ? `${(m.errorRate * 100).toFixed(1)}%` : "-"}</td>
                          <td className="py-1 text-right font-mono">{m ? `${Math.round(m.p99Ms)} ms` : "-"}</td>
                          <td className="py-1 pl-3 font-mono text-zinc-500">{s.version}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                {signals && signals.logs.length > 0 && (
                  <pre className="mt-3 max-h-32 overflow-auto rounded bg-zinc-950 p-2 font-mono text-[11px] leading-relaxed text-zinc-400">
                    {signals.logs.map((l) => `[${l.service}] ${l.level} ${l.message}`).join("\n")}
                  </pre>
                )}
                <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-zinc-800 pt-3">
                  <span className="text-xs text-zinc-500">Judge: break something else →</span>
                  {faults.map((f) => (
                    <Button key={f.id} variant="ghost" disabled={busy} onClick={() => act(() => post(`/incidents/${id}/faults/${f.id}`))}>
                      <span className="text-xs">{f.id.replace("judge-", "")}</span>
                    </Button>
                  ))}
                </div>
              </>
            )}
          </Card>

          {incident.evidence.length > 0 && (
            <Card title={`Evidence (${incident.evidence.length})`}>
              <ul className="space-y-1 text-xs">
                {incident.evidence.map((e) => (
                  <li key={e.id} className="flex gap-2">
                    <span className="w-20 shrink-0 font-mono text-zinc-500">{e.id}</span>
                    <span className="text-zinc-300">{e.summary}</span>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
