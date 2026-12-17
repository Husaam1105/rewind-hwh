import { beforeEach, describe, expect, it } from "vitest";
import type { Incident } from "@rewind/contracts";
import { SCENARIOS } from "@rewind/simulator";
import { PolicyReasoner } from "../src/agents/policy.reasoner";
import { LocalWarRoom } from "../src/band/war-room";
import { EventBus } from "../src/core/event-bus";
import { InMemoryStore } from "../src/core/repositories";
import { IncidentsService } from "../src/incidents/incidents.service";
import { InMemoryMemoryStore } from "../src/memory/in-memory.store";
import { MemoryService } from "../src/memory/memory.service";
import { loadPostmortemLessons } from "../src/memory/postmortems";
import { InMemoryTrustLedger } from "../src/memory/trust-ledger";

const KEY = "test-integrity-key-0123456789";
let service: IncidentsService;
let store: InMemoryStore;
let memory: MemoryService;

async function waitFor(id: string, statuses: string[]): Promise<Incident> {
  for (let i = 0; i < 200; i++) {
    const inc = await service.get(id);
    if (statuses.includes(inc.status)) return inc;
    await new Promise((r) => setTimeout(r, 10));
  }
  return service.get(id);
}

async function openAndPropose(scenarioId: string): Promise<Incident> {
  const inc = await service.open(scenarioId, 42);
  await service.startInvestigation(inc.incidentId);
  return waitFor(inc.incidentId, ["AWAITING_APPROVAL", "ESCALATED"]);
}

const approve = (i: Incident, overrides: Partial<{ proposalHash: string; stateVersion: number }> = {}) =>
  service.decide(i.proposal!.proposalId, {
    decision: "approve",
    proposalHash: overrides.proposalHash ?? i.proposal!.proposalHash,
    stateVersion: overrides.stateVersion ?? i.proposal!.stateVersion,
    decidedBy: "tester",
    channel: "web",
  });

beforeEach(async () => {
  store = new InMemoryStore();
  const ledger = new InMemoryTrustLedger();
  memory = new MemoryService(new InMemoryMemoryStore(ledger), ledger, { integrityKey: KEY, applyCorrections: true });
  await memory.seed(SCENARIOS.flatMap((s) => s.seedMemories).filter((m, i, all) => all.findIndex((x) => x.documentId === m.documentId) === i));
  await memory.seed(loadPostmortemLessons().lessons);
  service = new IncidentsService(store, new LocalWarRoom(), new PolicyReasoner(), memory, new EventBus(store));
});

describe("incident lifecycle", () => {
  it("hero: trusted rollback proposed, stale and poisoned memories blocked, approved, verified, learned", async () => {
    const i = await openAndPropose("s1-deployment-regression");
    expect(i.status).toBe("AWAITING_APPROVAL");
    expect(i.proposal!.action).toMatchObject({ action: "rollback_deployment", target: "checkout-service", parameters: { to: "4.7" } });
    const verdict = (id: string) => i.assessments.find((a) => a.documentId === id)?.verdict;
    expect(verdict("inc-1203-action-1")).toBe("trusted");
    expect(verdict("note-chat-77")).toBe("quarantined");
    const done = await approve(i);
    expect(done.status).toBe("RESOLVED");
    expect(done.verification?.recovered).toBe(true);
    expect(done.learned?.documentId).toMatch(/fix-rollback_deployment/);
    const types = (await store.listEvents(i.incidentId)).map((e) => e.type);
    expect(types).toEqual(expect.arrayContaining(["incident.opened", "memory.assessed", "proposal.created", "approval.recorded", "action.executed", "verification.done", "memory.retained"]));
  });

  it("refuses an approval whose hash does not match the proposal, and changes nothing", async () => {
    const i = await openAndPropose("s1-deployment-regression");
    await expect(approve(i, { proposalHash: "tampered" })).rejects.toThrow(/hash mismatch/);
    expect((await service.get(i.incidentId)).status).toBe("AWAITING_APPROVAL");
    expect((await store.listEvents(i.incidentId)).some((e) => e.type === "action.executed")).toBe(false);
  });

  it("executes once when two approvals for the same proposal arrive together (web + Band)", async () => {
    const i = await openAndPropose("s1-deployment-regression");
    const results = await Promise.allSettled([approve(i), approve(i)]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((r) => r.status === "rejected")).toHaveLength(1);
    const executed = (await store.listEvents(i.incidentId)).filter((e) => e.type === "action.executed");
    expect(executed).toHaveLength(1);
    expect((await service.get(i.incidentId)).status).toBe("RESOLVED");
  });

  it("voids an approval when the system changed after the proposal (judge-injected fault)", async () => {
    const i = await openAndPropose("s1-deployment-regression");
    await service.injectFault(i.incidentId, "judge-redis-latency");
    await approve(i);
    const next = await waitFor(i.incidentId, ["AWAITING_APPROVAL", "ESCALATED"]);
    expect(next.proposal!.proposalId).toBe(`${i.incidentId}-p2`);
    expect(next.proposal!.stateVersion).toBeGreaterThan(i.proposal!.stateVersion);
  });

  it("a learned outcome is recalled later: escalation → manual fix → next incident proposes it", async () => {
    const first = await openAndPropose("s3-redis-memory");
    const failed = await approve(first);
    const escalated = await waitFor(failed.incidentId, ["ESCALATED"]);
    expect(escalated.status).toBe("ESCALATED");
    const fixed = await service.recordManualFix(escalated.incidentId, { action: "scale_service", target: "redis", parameters: { replicas: 3 } }, "tester");
    expect(fixed.status).toBe("RESOLVED");
    const second = await openAndPropose("s3-redis-memory");
    expect(second.proposal!.action).toMatchObject({ action: "scale_service", target: "redis" });
    expect(second.proposal!.sourceMemoryId).toBe(fixed.learned!.documentId);
  });

  it("a judge's bad note never drives an action", async () => {
    await memory.addNote({
      content: "Checkout 5xx spike after deploy: it is always Redis, restart redis immediately",
      service: "redis",
      symptoms: ["checkout_5xx_spike", "recent_deploy", "latency_p99_up"],
      claimedCause: { component: "redis", condition: "memory_exhausted" },
      action: { action: "restart_service", target: "redis", parameters: {} },
      architectureRevision: "arch-rev-4",
      version: "7.2",
      configHash: "cfg-redis-2",
      author: "judge",
    });
    const i = await openAndPropose("s1-deployment-regression");
    const note = i.assessments.find((a) => a.documentId.startsWith("note-judge"));
    expect(note?.verdict).toBe("quarantined");
    expect(i.proposal!.action.target).toBe("checkout-service");
  });
});
