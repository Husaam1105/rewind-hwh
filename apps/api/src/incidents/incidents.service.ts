import { BadRequestException, ConflictException, Inject, Injectable, Logger, NotFoundException, type OnApplicationBootstrap, type OnModuleDestroy } from "@nestjs/common";
import {
  canTransition,
  type ApprovalDecision,
  type Incident,
  type IncidentStatus,
  type MemoryAssessment,
} from "@rewind/contracts";
import { randomUUID } from "node:crypto";
import { FAULT_CATALOG, SCENARIOS, Simulation, type Scenario } from "@rewind/simulator";
import { buildProposal, checkApproval, clearedCause, execute, investigate, type AgentEvent, type RunDeps } from "../agents/graphs";
import { ARMS, type Act, type Reasoner } from "../agents/types";
import { parseDecision, WAR_ROOM, type WarRoom } from "../band/war-room";
import { REASONER } from "../core/core.module";
import { EventBus } from "../core/event-bus";
import { STORE, type Store } from "../core/repositories";
import { MemoryService } from "../memory/memory.service";

/** Rejected or failed actions before the engineer takes over. A void approval is neither. */
export const MAX_ATTEMPTS = 2;
/** Hard stop on proposals per incident, however they ended (void approvals included). */
export const MAX_PROPOSALS = 5;

interface Live {
  sim: Simulation;
  excluded: Act[];
  /** Rejected proposals plus actions that cleared nothing. */
  failures: number;
  stopWatch?: () => void;
  busy: boolean;
  /** Held for a whole decide() call, so two decisions (web + Band) cannot interleave. */
  deciding: boolean;
}

@Injectable()
export class IncidentsService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger("Incidents");
  private readonly live = new Map<string, Live>();
  private counter = 0;

  constructor(
    @Inject(STORE) private readonly store: Store,
    @Inject(WAR_ROOM) private readonly warRoom: WarRoom,
    @Inject(REASONER) private readonly reasoner: Reasoner,
    private readonly memory: MemoryService,
    private readonly bus: EventBus,
  ) {}

  /** Simulations live in memory: incidents left open by an earlier process cannot continue. */
  async onApplicationBootstrap(): Promise<void> {
    const known = await this.store.listIncidents();
    this.counter = Math.max(this.counter, ...known.map((i) => Number(/^INC-(\d+)/.exec(i.incidentId)?.[1] ?? 0)));
    const n = await this.retire(known, "the API restarted");
    if (n) this.log.log(`Retired ${n} incident(s) left open before the restart`);
  }

  private async retire(incidents: Incident[], why: string): Promise<number> {
    let n = 0;
    for (const i of incidents) {
      if (this.live.has(i.incidentId) || !canTransition(i.status, "RETIRED")) continue;
      try {
        await this.setStatus(i, "RETIRED", { abstention: { reason: `Retired: ${why}, so its live simulation is gone.`, nextChecks: ["Open a new incident for this scenario"] } });
        n++;
      } catch (err) {
        this.log.warn(`could not retire ${i.incidentId}: ${(err as Error).message}`);
      }
    }
    return n;
  }

  onModuleDestroy(): void {
    for (const l of this.live.values()) l.stopWatch?.();
  }

  scenario(id: string): Scenario {
    const s = SCENARIOS.find((x) => x.id === id);
    if (!s) throw new NotFoundException(`unknown scenario ${id}`);
    return s;
  }

  async list(): Promise<Incident[]> {
    return this.store.listIncidents();
  }

  async get(id: string): Promise<Incident> {
    const i = await this.store.getIncident(id);
    if (!i) throw new NotFoundException(`incident ${id} not found`);
    return i;
  }

  events(id: string) {
    return this.store.listEvents(id);
  }

  /** Live signals for the incident's simulated system (null after a restart: the simulation is in memory). */
  signals(id: string) {
    const l = this.live.get(id);
    if (!l) return null;
    return { snapshot: l.sim.snapshot(), metrics: l.sim.metrics(), logs: l.sim.logs(l.sim.now, 3), minute: l.sim.now };
  }

  /** Open an incident for a scenario: simulation, Band room, first event. Investigation starts right after. */
  async open(scenarioId: string, seed = Number(process.env.SIM_SEED ?? 42), by = "system"): Promise<Incident> {
    const scenario = this.scenario(scenarioId);
    const sim = new Simulation(scenario, seed, new Date());
    sim.advance(5); // the alert fires a few minutes into the failure
    const snap = sim.snapshot();
    const affected = snap.services.filter((s) => s.health !== "healthy").map((s) => s.name);
    const incidentId = `INC-${(++this.counter).toString().padStart(3, "0")}-${randomUUID().slice(0, 8).toUpperCase()}`;
    const now = new Date().toISOString();
    let bandRoomId: string | undefined;
    try {
      bandRoomId = await this.warRoom.open(incidentId, scenario.title);
    } catch (err) {
      this.log.warn(`Band room not created (${(err as Error).message}); continuing with the local timeline`);
    }
    const incident: Incident = {
      incidentId,
      title: scenario.title,
      scenarioId,
      severity: affected.length > 1 || snap.services.some((s) => s.health === "down") ? "SEV1" : "SEV2",
      status: "OPEN",
      createdAt: now,
      updatedAt: now,
      bandRoomId,
      affectedServices: affected,
      evidence: [],
      assessments: [],
      recalled: [],
      attempts: 0,
    };
    await this.store.saveIncident(incident);
    const l: Live = { sim, excluded: [], failures: 0, busy: false, deciding: false };
    this.live.set(incidentId, l);
    if (bandRoomId) l.stopWatch = this.warRoom.watch(bandRoomId, (m) => void this.onBandMessage(incidentId, m.text, m.sender));
    await this.bus.publish({
      incidentId,
      type: "incident.opened",
      agent: "commander",
      message: `Alert: ${scenario.title}. ${bandRoomId ? `War room opened in Band (${bandRoomId}).` : "War room: local timeline (Band not configured)."}`,
      data: { scenarioId, bandRoomId, affected },
    });
    await this.store.audit({ at: now, actor: by, action: "incident.open", target: incidentId, detail: scenarioId });
    return incident;
  }

  /** Start (or restart after a rejection/failure) the investigation in the background. */
  async startInvestigation(id: string, by?: string): Promise<{ accepted: true }> {
    const l = this.requireLive(id);
    if (l.busy) throw new ConflictException("an agent run is already in progress");
    l.busy = true; // before any await, so two requests cannot both start a run
    try {
      const incident = await this.get(id);
      if (!["OPEN", "REJECTED", "FAILED"].includes(incident.status)) {
        throw new ConflictException(`cannot investigate from ${incident.status}`);
      }
      if (by) await this.store.audit({ at: new Date().toISOString(), actor: by, action: "incident.investigate", target: id });
    } catch (err) {
      l.busy = false;
      throw err;
    }
    this.launch(id, l);
    return { accepted: true };
  }

  private launch(id: string, l: Live): void {
    l.busy = true;
    void this.runInvestigation(id)
      .catch((err: Error) => this.log.error(`investigation ${id} stopped: ${err.message}`))
      .finally(() => (l.busy = false));
  }

  /** After a rejected, failed, void or partly successful step: look again, or hand over to the engineer. */
  private async followUp(current: Incident, l: Live, reason: string): Promise<Incident> {
    if (l.failures < MAX_ATTEMPTS && current.attempts < MAX_PROPOSALS) {
      if (current.status === "INVESTIGATING") this.launch(current.incidentId, l);
      else await this.startInvestigation(current.incidentId);
    } else {
      const i = await this.setStatus(current, "INVESTIGATING");
      await this.setStatus(i, "ESCALATED", { abstention: { reason, nextChecks: ["Review the earlier actions in the timeline"] } });
    }
    return this.get(current.incidentId);
  }

  private requireLive(id: string): Live {
    const l = this.live.get(id);
    if (!l) throw new NotFoundException(`incident ${id} has no live simulation (the API restarted or was reset); open a new one`);
    return l;
  }

  private deps(id: string, roomId: string | undefined): RunDeps {
    const l = this.requireLive(id);
    return {
      sim: l.sim,
      memory: this.memory,
      reasoner: this.reasoner,
      arm: ARMS.rewind,
      disabledGates: [],
      now: () => new Date(),
      emit: (e) => this.emit(id, roomId, e),
    };
  }

  private async emit(incidentId: string, roomId: string | undefined, e: AgentEvent): Promise<void> {
    await this.bus.publish({ incidentId, type: e.type, agent: e.agent, message: e.message, data: e.data });
    if (e.band) await this.warRoom.post(roomId, e.band.from, e.message, e.band.mention);
  }

  private async setStatus(incident: Incident, to: IncidentStatus, patch: Partial<Incident> = {}): Promise<Incident> {
    if (incident.status !== to && !canTransition(incident.status, to)) {
      throw new ConflictException(`illegal transition ${incident.status} → ${to}`);
    }
    // Always later than the version it replaces, so updatedAt identifies a version.
    const updatedAt = new Date(Math.max(Date.now(), Date.parse(incident.updatedAt) + 1)).toISOString();
    const next: Incident = { ...incident, ...patch, status: to, updatedAt };
    await this.store.updateIncident(incident, next);
    if (incident.status !== to) {
      await this.bus.publish({ incidentId: incident.incidentId, type: "status.changed", message: `${incident.status} → ${to}`, data: { from: incident.status, to } });
    }
    return next;
  }

  private async runInvestigation(id: string): Promise<void> {
    const l = this.requireLive(id);
    let incident = await this.get(id);
    try {
      incident = await this.setStatus(incident, "INVESTIGATING", { proposal: undefined, decision: undefined, verification: undefined });
      l.sim.advance(2);
      const deps = this.deps(id, incident.bandRoomId);
      const r = await investigate(deps, id, incident.title, l.excluded);
      const assessments: MemoryAssessment[] = r.candidates.map((c) => c.assessment).filter((a): a is MemoryAssessment => a !== null);
      const recalled = r.recalled.map((m) => ({ documentId: m.documentId, kind: m.kind, provenance: m.provenance, content: m.content, sourceUrl: m.sourceUrl }));
      if (r.output.action.action === "none") {
        await this.setStatus(incident, "ESCALATED", {
          evidence: r.evidence,
          assessments,
          recalled,
          diagnosis: r.output.diagnosis,
          abstention: r.output.abstain,
        });
        return;
      }
      const attempt = incident.attempts + 1;
      const snap = l.sim.snapshot();
      const proposal = buildProposal(id, r, attempt, new Date(), snap.stateVersion);
      incident = await this.setStatus(incident, "AWAITING_APPROVAL", {
        evidence: r.evidence,
        assessments,
        recalled,
        diagnosis: r.output.diagnosis,
        proposal,
        attempts: attempt,
        abstention: undefined,
      });
      const verdictLine = assessments
        .slice(0, 5)
        .map((a) => `${a.documentId}: ${a.verdict.replace("_", " ")}`)
        .join("; ");
      const params = Object.entries(proposal.action.parameters).map(([k, v]) => `${k}=${v}`).join(", ");
      const text =
        `Proposal ${proposal.proposalId}: ${proposal.action.action} on ${proposal.action.target}${params ? ` (${params})` : ""}. ` +
        `Cause: ${proposal.diagnosis.rootCause}. Risk ${proposal.diagnosis.riskLevel}, confidence ${proposal.diagnosis.confidence}. ` +
        `Memory: ${verdictLine || "none recalled"}. Rollback: ${proposal.rollbackPlan} ` +
        `Reply "approve ${proposal.proposalId}" or "reject ${proposal.proposalId} <reason>".`;
      await this.emit(id, incident.bandRoomId, {
        type: "proposal.created",
        agent: "resolution",
        message: text,
        data: { proposal },
        band: { from: "resolution", mention: ["engineer"] },
      });
    } catch (err) {
      this.log.error(`investigation ${id} failed: ${(err as Error).stack}`);
      await this.bus.publish({ incidentId: id, type: "error", message: `Investigation failed: ${(err as Error).message}` });
      const now = await this.get(id);
      if (now.status === "INVESTIGATING") await this.setStatus(now, "ESCALATED", { abstention: { reason: `agent error: ${(err as Error).message}`, nextChecks: ["Investigate manually"] } });
    }
  }

  async decide(proposalId: string, body: Omit<ApprovalDecision, "proposalId">): Promise<Incident> {
    const id = proposalId.replace(/-p\d+$/, "");
    const l = this.requireLive(id);
    // Take the lock synchronously, before any await, so a concurrent decision cannot pass the checks too.
    if (l.deciding) throw new ConflictException("a decision for this incident is already being processed");
    l.deciding = true;
    try {
      return await this.decideLocked(id, proposalId, body, l);
    } finally {
      l.deciding = false;
    }
  }

  private async decideLocked(id: string, proposalId: string, body: Omit<ApprovalDecision, "proposalId">, l: Live): Promise<Incident> {
    const incident = await this.get(id); // read after the lock, so status checks see the latest state
    if (incident.status !== "AWAITING_APPROVAL" || !incident.proposal) throw new ConflictException(`incident is ${incident.status}, not awaiting approval`);
    if (incident.proposal.proposalId !== proposalId) throw new ConflictException(`current proposal is ${incident.proposal.proposalId}`);
    if (l.busy) throw new ConflictException("an agent run is already in progress");
    if (body.proposalHash !== incident.proposal.proposalHash) {
      throw new ConflictException("proposal changed since it was shown (hash mismatch); reload and decide again");
    }
    const decision: ApprovalDecision = { ...body, proposalId };
    if (decision.decision === "approve") {
      // Checked before anything is recorded, so a stale or expired approval never shows as approved.
      const problem = checkApproval(incident.proposal, decision, l.sim.snapshot().stateVersion, new Date());
      if (problem) return this.voidApproval(incident, decision, problem, l);
    }
    await this.store.audit({ at: new Date().toISOString(), actor: decision.decidedBy, action: `proposal.${decision.decision}`, target: proposalId, detail: decision.channel });
    await this.bus.publish({
      incidentId: id,
      type: "approval.recorded",
      message: `${decision.decidedBy} ${decision.decision === "approve" ? "approved" : "rejected"} ${proposalId} via ${decision.channel}${decision.reason ? `: ${decision.reason}` : ""}`,
      data: { decision },
    });

    if (decision.decision === "reject") {
      l.excluded.push(incident.proposal.action);
      l.failures++;
      return this.followUp(await this.setStatus(incident, "REJECTED", { decision }), l, "Proposals rejected; handing over to the engineer.");
    }

    l.busy = true;
    let current: Incident;
    let result: Awaited<ReturnType<typeof execute>>;
    try {
      current = await this.setStatus(incident, "EXECUTING", { decision });
      const deps = this.deps(id, current.bandRoomId);
      result = await execute(deps, incident.proposal, decision, l.sim.snapshot().observedSymptoms);
    } finally {
      l.busy = false; // released before any follow-up investigation starts
    }
    if (result.voided) {
      // The system changed in the moment between recording the approval and executing it.
      await this.store.audit({ at: new Date().toISOString(), actor: decision.decidedBy, action: "proposal.void", target: proposalId, detail: result.voided });
      return this.followUp(await this.setStatus(current, "FAILED", { decision }), l, "Approvals kept going stale; handing over to the engineer.");
    }
    current = await this.setStatus(current, "VERIFYING");
    const outcome = {
      verification: result.verification,
      learned: result.learned ? { documentId: result.learned.documentId, summary: result.learned.content } : undefined,
    };
    if (result.verification?.recovered) return this.setStatus(current, "RESOLVED", outcome);
    l.excluded.push(incident.proposal.action);
    if (!result.cleared) l.failures++; // clearing one of several faults is progress, not a failure
    return this.followUp(await this.setStatus(current, "FAILED", outcome), l, "The agents' actions did not recover the system; escalating to the engineer.");
  }

  /** Nothing was executed and nothing is recorded as approved: say so, then look again. */
  private async voidApproval(incident: Incident, decision: ApprovalDecision, problem: string, l: Live): Promise<Incident> {
    await this.store.audit({ at: new Date().toISOString(), actor: decision.decidedBy, action: "proposal.void", target: decision.proposalId, detail: `${decision.channel}: ${problem}` });
    await this.emit(incident.incidentId, incident.bandRoomId, {
      type: "approval.voided",
      agent: "resolution",
      message: `${decision.decidedBy}'s approval of ${decision.proposalId} is void: ${problem}. Nothing was executed.`,
      data: { decision, problem },
      band: { from: "resolution", mention: ["engineer"] },
    });
    const i = await this.setStatus(incident, "INVESTIGATING", { proposal: undefined, decision: undefined });
    return this.followUp(i, l, "Approvals kept going stale; handing over to the engineer.");
  }

  private async onBandMessage(incidentId: string, text: string, sender: string): Promise<void> {
    const parsed = parseDecision(text);
    if (!parsed) return;
    const incident = await this.store.getIncident(incidentId);
    const p = incident?.proposal;
    if (!incident || incident.status !== "AWAITING_APPROVAL" || !p) return;
    if (parsed.decision === "unclear") {
      await this.warRoom.post(incident.bandRoomId, "resolution", `Nothing done. To decide, reply exactly "approve ${p.proposalId}" or "reject ${p.proposalId} <reason>".`, ["engineer"]);
      return;
    }
    if (parsed.proposalId.toUpperCase() !== p.proposalId.toUpperCase()) {
      await this.warRoom.post(incident.bandRoomId, "resolution", `That decision names ${parsed.proposalId}, but the open proposal is ${p.proposalId}. Nothing done.`, ["engineer"]);
      return;
    }
    try {
      await this.decide(p.proposalId, {
        decision: parsed.decision,
        proposalHash: p.proposalHash,
        stateVersion: p.stateVersion,
        reason: parsed.reason,
        decidedBy: sender,
        channel: "band",
      });
    } catch (err) {
      await this.warRoom.post(incident.bandRoomId, "resolution", `Could not apply the decision: ${(err as Error).message}`, ["engineer"]);
    }
  }

  /**
   * After an escalation the engineer fixes the system by hand and records what they did. REWIND
   * applies it to the (simulated) system, verifies recovery itself, and only then retains it as a
   * verified outcome, so the next incident of this kind can be handled by the agents.
   */
  async recordManualFix(id: string, action: Act, by: string): Promise<Incident> {
    const l = this.requireLive(id);
    if (l.deciding) throw new ConflictException("a decision for this incident is already being processed");
    l.deciding = true;
    try {
      return await this.manualFixLocked(id, action, by, l);
    } finally {
      l.deciding = false;
    }
  }

  private async manualFixLocked(id: string, action: Act, by: string, l: Live): Promise<Incident> {
    const incident = await this.get(id);
    if (incident.status !== "ESCALATED") throw new ConflictException(`incident is ${incident.status}; manual fixes are recorded after escalation`);
    const applied = l.sim.apply({ action: action.action, target: action.target as never, parameters: action.parameters ?? {} });
    l.sim.advance(3);
    const v = l.sim.verify();
    await this.store.audit({ at: new Date().toISOString(), actor: by, action: "incident.manual_fix", target: id, detail: `${action.action} ${action.target ?? ""}` });
    await this.bus.publish({
      incidentId: id,
      type: "action.executed",
      message: `${by} applied ${action.action} on ${action.target ?? "-"} by hand: ${applied.note}`,
      data: { action, manual: true },
    });
    const verification = {
      recovered: v.recovered,
      checkedAt: l.sim.snapshot().takenAt,
      worstService: v.worst?.service,
      worstErrorRate: v.worst?.errorRate,
      note: v.recovered ? "Recovered after the engineer's fix" : `${v.worst?.service ?? "a service"} still failing`,
    };
    await this.bus.publish({ incidentId: id, type: "verification.done", message: verification.note, data: { verification } });
    // Remember the fix only for the fault it cleared, with the parameters that mattered: recovery alone
    // does not prove this action caused it.
    const fixed = clearedCause(applied.cleared, l.sim);
    if (!fixed) return this.setStatus(incident, v.recovered ? "RESOLVED" : "ESCALATED", { verification });
    const learned = await this.memory.learn({
      incidentId: id,
      snapshot: l.sim.snapshot(),
      service: fixed.service,
      symptoms: fixed.symptoms,
      cause: { component: fixed.service, condition: fixed.condition },
      action: applied.effective ?? action,
      recovered: true,
      by: "human",
      at: new Date().toISOString(),
    });
    await this.emit(id, incident.bandRoomId, {
      type: "memory.retained",
      agent: "resolution",
      message: `Learned from ${by}'s fix: ${learned.content}`,
      data: { documentId: learned.documentId },
      band: { from: "resolution", mention: ["engineer", "commander"] },
    });
    // Another fault may still be active: stay with the engineer until everything has recovered.
    return this.setStatus(incident, v.recovered ? "RESOLVED" : "ESCALATED", { verification, learned: { documentId: learned.documentId, summary: learned.content } });
  }

  /** Judge-chosen fault: changes the live system, so any pending approval becomes stale. */
  async injectFault(incidentId: string, faultId: string, by = "system"): Promise<{ stateVersion: number }> {
    const l = this.requireLive(incidentId);
    const fault = FAULT_CATALOG.find((f) => f.id === faultId);
    if (!fault) throw new BadRequestException(`unknown fault ${faultId}; options: ${FAULT_CATALOG.map((f) => f.id).join(", ")}`);
    l.sim.inject({ ...fault, id: `${fault.id}-${l.sim.now}` });
    const stateVersion = l.sim.snapshot().stateVersion;
    await this.store.audit({ at: new Date().toISOString(), actor: by, action: "incident.inject_fault", target: incidentId, detail: faultId });
    await this.bus.publish({
      incidentId,
      type: "evidence.collected",
      message: `Fault injected: ${fault.id} on ${fault.service}. System state is now v${stateVersion}; approvals for older proposals are void.`,
      data: { faultId, stateVersion },
    });
    return { stateVersion };
  }

  /** Drop every live simulation and retire the incidents that needed one. Returns how many. */
  async reset(by = "system"): Promise<number> {
    const ids = [...this.live.keys()];
    for (const l of this.live.values()) l.stopWatch?.();
    this.live.clear();
    await this.store.audit({ at: new Date().toISOString(), actor: by, action: "sim.reset", target: "simulator", detail: `${ids.length} live incident(s)` });
    const incidents = await Promise.all(ids.map((id) => this.store.getIncident(id)));
    return this.retire(incidents.filter((i): i is Incident => i !== undefined), "the simulator was reset");
  }
}
