import type { EvidenceItem, ServiceName } from "@rewind/contracts";
import type { Simulation } from "@rewind/simulator";

/**
 * The Investigator's evidence: what an engineer would look at first. Every item gets a stable id
 * so the diagnosis can cite it and code can check the citation.
 */
export function collectEvidence(sim: Simulation): EvidenceItem[] {
  const items: EvidenceItem[] = [];
  const snap = sim.snapshot();
  const baseline = new Map(sim.scenario.topology.services.map((s) => [s.name, s]));
  let n = 0;
  const add = (kind: EvidenceItem["kind"], service: ServiceName, summary: string) =>
    items.push({ id: `ev-${kind}-${++n}`, kind, service, summary: summary.slice(0, 400) });

  for (const s of snap.services.filter((x) => x.health !== "healthy")) {
    add("health", s.name, `${s.name} ${s.version} is ${s.health}${s.conditions.length ? ` (${s.conditions.join(", ")})` : ""}`);
  }
  for (const m of sim.metrics()) {
    const base = baseline.get(m.service);
    if (!base) continue;
    const errUp = m.errorRate > Math.max(0.01, base.baseErrorRate * 5);
    const latUp = m.p99Ms > base.baseLatencyMs * 3 * 2;
    if (errUp || latUp) {
      add("metric", m.service, `${m.service} error rate ${(m.errorRate * 100).toFixed(1)}% (baseline ${(base.baseErrorRate * 100).toFixed(1)}%), p99 ${m.p99Ms} ms (baseline ~${base.baseLatencyMs * 3} ms)`);
    }
  }
  const seen = new Set<string>();
  for (const l of sim.logs(sim.now, 2)) {
    const key = `${l.service}:${l.message.replace(/rid=\w+ /, "")}`;
    if (seen.has(key)) continue;
    seen.add(key);
    add("log", l.service, `[${l.service}] ${l.level} ${l.message}`);
  }
  for (const d of sim.scenario.deployments) {
    add("deploy", d.service, `${d.service} deployed ${d.from} → ${d.to} at minute ${d.atMinute}`);
  }
  return items;
}

export function recentDeploys(sim: Simulation): { service: string; from: string; to: string }[] {
  return sim.scenario.deployments.map((d) => ({ service: d.service, from: d.from, to: d.to }));
}
