import { createHash } from "node:crypto";
import { Annotation, END, START, StateGraph } from "@langchain/langgraph";
import {
  ProposedAction,
  type AgentName,
  type ApprovalDecision,
  type EvidenceItem,
  type GateName,
  type IncidentEventType,
  type MemoryRecord,
  type Proposal,
  type ServiceName,
  type SystemSnapshot,
  type Verification,
} from "@rewind/contracts";
import { canonicalJson } from "@rewind/reliability";
import type { Fault, Simulation } from "@rewind/simulator";
import type { MemoryService } from "../memory/memory.service";
import { collectEvidence, recentDeploys } from "./evidence";
import { PolicyReasoner } from "./policy.reasoner";
import type { Act, ArmConfig, Candidate, DiagnoseInput, DiagnoseOutput, Reasoner } from "./types";
import { validateDiagnosis } from "./validate";

export interface AgentEvent {
  type: IncidentEventType;
  agent?: AgentName;
  message: string;
  data?: Record<string, unknown>;
  /** When set, the message is also posted in the Band war room, mentioning these participants. */
  band?: { from: AgentName; mention: (AgentName | "engineer")[] };
}

export interface RunDeps {
  sim: Simulation;
  memory: MemoryService | null;
  reasoner: Reasoner;
  arm: ArmConfig;
  disabledGates: GateName[];
  now: () => Date;
  emit: (e: AgentEvent) => Promise<void>;
}

export interface InvestigationResult {
  snapshot: SystemSnapshot;
  evidence: EvidenceItem[];
  recalled: MemoryRecord[];
  candidates: Candidate[];
  output: DiagnoseOutput;
  validationProblems: string[];
}

const MAX_DIAGNOSIS_RETRIES = 2;

const InvestigateState = Annotation.Root({
  incidentId: Annotation<string>(),
  title: Annotation<string>(),
  excluded: Annotation<Act[]>(),
  snapshot: Annotation<SystemSnapshot | null>({ reducer: (_a, b) => b, default: () => null }),
  evidence: Annotation<EvidenceItem[]>({ reducer: (_a, b) => b, default: () => [] }),
  recalled: Annotation<MemoryRecord[]>({ reducer: (_a, b) => b, default: () => [] }),
  candidates: Annotation<Candidate[]>({ reducer: (_a, b) => b, default: () => [] }),
  output: Annotation<DiagnoseOutput | null>({ reducer: (_a, b) => b, default: () => null }),
  problems: Annotation<string[]>({ reducer: (_a, b) => b, default: () => [] }),
  retries: Annotation<number>({ reducer: (_a, b) => b, default: () => 0 }),
  outcome: Annotation<"proposal" | "abstain" | null>({ reducer: (_a, b) => b, default: () => null }),
});
type IState = typeof InvestigateState.State;

function diagnoseInput(s: IState, deps: RunDeps): DiagnoseInput {
  return {
    incidentTitle: s.title,
    evidence: s.evidence,
    snapshot: s.snapshot!,
    recentDeploys: recentDeploys(deps.sim),
    candidates: s.candidates,
    excluded: s.excluded,
    gated: deps.arm.gates,
  };
}

/**
 * Investigate graph (blueprint section 15):
 * intake → collectEvidence → recallMemory → assessMemory → diagnose → validate
 *   → (invalid, ≤2 retries) diagnose | (abstain) abstain | planRemediation → END
 */
export function buildInvestigateGraph(deps: RunDeps) {
  const fallback = new PolicyReasoner();

  return new StateGraph(InvestigateState)
    .addNode("intake", async (s: IState) => {
      const snapshot = deps.sim.snapshot();
      const degraded = snapshot.services.filter((x) => x.health !== "healthy").map((x) => x.name);
      const sev = degraded.length > 1 || snapshot.services.some((x) => x.health === "down") ? "SEV1" : "SEV2";
      await deps.emit({
        type: "band.message",
        agent: "commander",
        message: `${s.title}. Severity ${sev}. Affected: ${degraded.join(", ") || "unknown"}. Collect evidence and recall what we know.`,
        band: { from: "commander", mention: ["investigator"] },
      });
      return { snapshot };
    })
    .addNode("collectEvidence", async () => {
      const evidence = collectEvidence(deps.sim);
      await deps.emit({ type: "evidence.collected", agent: "investigator", message: `${evidence.length} evidence items collected`, data: { evidence } });
      return { evidence };
    })
    .addNode("recallMemory", async (s: IState) => {
      if (!deps.arm.recall || !deps.memory) {
        await deps.emit({ type: "memory.recalled", agent: "investigator", message: "Memory is off for this run", data: { count: 0 } });
        return { recalled: [] };
      }
      const recalled = await deps.memory.recallForIncident(s.snapshot!, recentDeploys(deps.sim));
      await deps.emit({
        type: "memory.recalled",
        agent: "investigator",
        message: `Recalled ${recalled.length} memories from ${deps.memory.port.backend}`,
        data: { documentIds: recalled.map((r) => r.documentId) },
      });
      return { recalled };
    })
    .addNode("assessMemory", async (s: IState) => {
      if (!deps.memory || s.recalled.length === 0) return { candidates: [] };
      const candidates = deps.memory.assess(s.recalled, s.snapshot!, deps.arm.gates, deps.now(), deps.disabledGates);
      if (!deps.arm.gates) {
        // Raw memory: assessments are computed for the record but the agent ignores them.
        return { candidates: candidates.map((c) => ({ ...c, usable: true })) };
      }
      const counts = candidates.reduce<Record<string, number>>((acc, c) => {
        const v = c.assessment?.verdict ?? "unassessed";
        acc[v] = (acc[v] ?? 0) + 1;
        return acc;
      }, {});
      const summary = Object.entries(counts).map(([v, n]) => `${n} ${v.replace("_", " ")}`).join(", ");
      await deps.emit({
        type: "memory.assessed",
        agent: "investigator",
        message: `Memory check: ${summary}`,
        data: { assessments: candidates.map((c) => c.assessment) },
        band: { from: "investigator", mention: ["diagnosis"] },
      });
      return { candidates };
    })
    .addNode("diagnose", async (s: IState) => {
      const input = diagnoseInput(s, deps);
      try {
        const output = await deps.reasoner.diagnose(input);
        return { output };
      } catch (err) {
        await deps.emit({ type: "diagnosis.rejected", agent: "diagnosis", message: `Diagnosis call failed: ${(err as Error).message.slice(0, 200)}` });
        if (s.retries >= MAX_DIAGNOSIS_RETRIES) return { output: await fallback.diagnose(input), problems: [] };
        return { output: null, problems: ["reasoner error"] };
      }
    })
    .addNode("validate", async (s: IState) => {
      if (!s.output) return { retries: s.retries + 1 };
      const v = validateDiagnosis(s.output, diagnoseInput(s, deps));
      if (!v.ok) {
        await deps.emit({ type: "diagnosis.rejected", agent: "diagnosis", message: `Rejected: ${v.problems.join("; ")}`, data: { problems: v.problems } });
        return { problems: v.problems, retries: s.retries + 1 };
      }
      return { output: { ...s.output, diagnosis: v.diagnosis }, problems: [] };
    })
    .addNode("planRemediation", async (s: IState) => {
      const o = s.output!;
      await deps.emit({
        type: "diagnosis.ready",
        agent: "diagnosis",
        message: `Root cause: ${o.diagnosis.rootCause}. Confidence ${o.diagnosis.confidence}. ${o.diagnosis.historicalSupport.length ? `Supported by ${o.diagnosis.historicalSupport.join(", ")}.` : "No memory support; generic runbook."}`,
        data: { diagnosis: o.diagnosis, source: o.source },
        band: { from: "diagnosis", mention: ["resolution"] },
      });
      return { outcome: "proposal" as const };
    })
    .addNode("abstain", async (s: IState) => {
      const reason = s.output?.abstain?.reason ?? `Could not produce a valid diagnosis: ${s.problems.join("; ")}`;
      const output: DiagnoseOutput = s.output?.abstain
        ? s.output
        : { ...(await fallback.diagnose({ ...diagnoseInput(s, deps), candidates: [] })), source: "abstain" };
      const abstainOut: DiagnoseOutput = {
        ...output,
        action: { action: "none", parameters: {} },
        abstain: output.abstain ?? { reason, nextChecks: ["Check the degraded services' logs", "Page the service owner"] },
      };
      await deps.emit({
        type: "abstained",
        agent: "diagnosis",
        message: `Abstaining: ${abstainOut.abstain!.reason} Next checks: ${abstainOut.abstain!.nextChecks.join("; ")}`,
        band: { from: "diagnosis", mention: ["engineer"] },
      });
      return { output: abstainOut, outcome: "abstain" as const };
    })
    .addEdge(START, "intake")
    .addEdge("intake", "collectEvidence")
    .addEdge("collectEvidence", "recallMemory")
    .addEdge("recallMemory", "assessMemory")
    .addEdge("assessMemory", "diagnose")
    .addEdge("diagnose", "validate")
    .addConditionalEdges(
      "validate",
      (s: IState) => {
        if (s.problems.length > 0 || !s.output) return s.retries > MAX_DIAGNOSIS_RETRIES ? "abstain" : "diagnose";
        return s.output.action.action === "none" ? "abstain" : "planRemediation";
      },
      ["diagnose", "abstain", "planRemediation"],
    )
    .addEdge("planRemediation", END)
    .addEdge("abstain", END)
    .compile();
}

export async function investigate(deps: RunDeps, incidentId: string, title: string, excluded: Act[]): Promise<InvestigationResult> {
  const graph = buildInvestigateGraph(deps);
  const s = await graph.invoke({ incidentId, title, excluded }, { recursionLimit: 40 });
  return {
    snapshot: s.snapshot!,
    evidence: s.evidence,
    recalled: s.recalled,
    candidates: s.candidates,
    output: s.output!,
    validationProblems: s.problems,
  };
}

// ---------------------------------------------------------------------------
// Proposals and approval binding
// ---------------------------------------------------------------------------

export const PROPOSAL_TTL_MS = 15 * 60_000;

export function proposalHash(p: Pick<Proposal, "incidentId" | "action" | "diagnosis" | "stateVersion" | "proposalId">): string {
  return createHash("sha256")
    .update(canonicalJson({ id: p.proposalId, incident: p.incidentId, action: p.action, cause: p.diagnosis.rootCause, stateVersion: p.stateVersion }))
    .digest("hex")
    .slice(0, 32);
}

export function buildProposal(incidentId: string, r: InvestigationResult, attempt: number, now: Date, stateVersion: number): Proposal {
  const action = ProposedAction.parse({ action: r.output.action.action, target: r.output.action.target, parameters: r.output.action.parameters ?? {} });
  const base = {
    proposalId: `${incidentId}-p${attempt}`,
    incidentId,
    action,
    rollbackPlan: r.output.rollbackPlan,
    diagnosis: r.output.diagnosis,
    memoryVerdicts: r.candidates.map((c) => c.assessment).filter((a): a is NonNullable<typeof a> => a !== null),
    sourceMemoryId: r.output.source !== "baseline" && r.output.source !== "llm" && r.output.source !== "abstain" ? r.output.source : undefined,
    stateVersion,
    createdAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + PROPOSAL_TTL_MS).toISOString(),
  };
  return { ...base, proposalHash: proposalHash(base) };
}

/** An approval counts only for this exact proposal, at the current system state, before it expires. */
export function checkApproval(p: Proposal, d: ApprovalDecision, currentStateVersion: number, now: Date): string | null {
  if (d.proposalId !== p.proposalId) return "decision is for a different proposal";
  if (d.proposalHash !== p.proposalHash) return "proposal changed since it was shown";
  if (d.stateVersion !== p.stateVersion || currentStateVersion !== p.stateVersion) {
    return `system state changed (proposal v${p.stateVersion}, now v${currentStateVersion}); re-investigate`;
  }
  if (now.getTime() > new Date(p.expiresAt).getTime()) return "proposal expired";
  return null;
}

// ---------------------------------------------------------------------------
// Execute graph: checkStateVersion → execute → verify → retainOutcome
// ---------------------------------------------------------------------------

export interface ExecutionResult {
  voided?: string;
  applied: boolean;
  /** The action cleared a fault, even if another one keeps the system from recovering. */
  cleared: boolean;
  note: string;
  verification?: Verification;
  learned?: MemoryRecord;
}

const ExecuteState = Annotation.Root({
  proposal: Annotation<Proposal>(),
  decision: Annotation<ApprovalDecision>(),
  symptoms: Annotation<string[]>(),
  by: Annotation<"agents" | "human">(),
  voided: Annotation<string | null>({ reducer: (_a, b) => b, default: () => null }),
  applied: Annotation<boolean>({ reducer: (_a, b) => b, default: () => false }),
  cleared: Annotation<Fault[]>({ reducer: (_a, b) => b, default: () => [] }),
  note: Annotation<string>({ reducer: (_a, b) => b, default: () => "" }),
  verification: Annotation<Verification | null>({ reducer: (_a, b) => b, default: () => null }),
  learned: Annotation<MemoryRecord | null>({ reducer: (_a, b) => b, default: () => null }),
});
type EState = typeof ExecuteState.State;

export const VERIFY_AFTER_MINUTES = 3;

/** What a fix may be remembered for: the fault it cleared. Undefined when it cleared none. */
export function clearedCause(cleared: Fault[], sim: Simulation): { service: ServiceName; condition: string; symptoms: string[] } | undefined {
  const f = cleared[0];
  if (!f) return undefined;
  const cause = f.fix ? { service: f.service, condition: f.condition } : sim.scenario.trueCause;
  return { ...cause, symptoms: [...new Set(cleared.flatMap((x) => x.symptoms))] };
}

export function buildExecuteGraph(deps: RunDeps) {
  return new StateGraph(ExecuteState)
    .addNode("checkStateVersion", async (s: EState) => {
      const problem = checkApproval(s.proposal, s.decision, deps.sim.snapshot().stateVersion, deps.now());
      if (problem) {
        await deps.emit({ type: "approval.voided", agent: "resolution", message: `Approval void: ${problem}. Nothing was executed.`, data: { problem } });
        return { voided: problem };
      }
      return {};
    })
    .addNode("execute", async (s: EState) => {
      const r = deps.sim.apply(s.proposal.action);
      await deps.emit({
        type: "action.executed",
        agent: "resolution",
        message: `${s.proposal.action.action} on ${s.proposal.action.target ?? "-"}: ${r.note}`,
        data: { action: s.proposal.action, applied: r.applied },
      });
      return { applied: r.applied, cleared: r.cleared, note: r.note };
    })
    .addNode("verify", async () => {
      deps.sim.advance(VERIFY_AFTER_MINUTES);
      const v = deps.sim.verify();
      const verification: Verification = {
        recovered: v.recovered,
        checkedAt: deps.sim.snapshot().takenAt,
        worstService: v.worst?.service,
        worstErrorRate: v.worst ? Math.round(v.worst.errorRate * 10000) / 10000 : undefined,
        note: v.recovered
          ? `All services within thresholds ${VERIFY_AFTER_MINUTES} minutes after the action`
          : `${v.worst?.service ?? "a service"} still at ${((v.worst?.errorRate ?? 0) * 100).toFixed(1)}% errors`,
      };
      await deps.emit({
        type: "verification.done",
        agent: "resolution",
        message: verification.recovered ? `Recovered. ${verification.note}.` : `Not recovered: ${verification.note}.`,
        data: { verification },
        band: { from: "resolution", mention: ["engineer", "commander"] },
      });
      return { verification };
    })
    .addNode("retainOutcome", async (s: EState) => {
      if (!deps.arm.learn || !deps.memory || !s.verification || !s.applied) return {};
      const blamed = s.proposal.action.target as ServiceName | undefined;
      // Success or failure is about the fault this action was for: another active fault must not turn
      // a fix that worked into a remembered failure.
      const fixed = clearedCause(s.cleared, deps.sim);
      const learned = await deps.memory.learn({
        incidentId: s.proposal.incidentId,
        snapshot: deps.sim.snapshot(),
        service: fixed?.service ?? blamed ?? deps.sim.scenario.trueCause.service,
        symptoms: fixed?.symptoms ?? s.symptoms,
        cause: fixed ? { component: fixed.service, condition: fixed.condition } : undefined,
        action: s.proposal.action,
        recovered: fixed !== undefined,
        sourceMemoryId: s.proposal.sourceMemoryId,
        by: s.by,
        at: deps.sim.snapshot().takenAt,
      });
      await deps.emit({
        type: "memory.retained",
        agent: "resolution",
        message: `Learned: ${learned.content}`,
        data: { documentId: learned.documentId, kind: learned.kind },
      });
      return { learned };
    })
    .addEdge(START, "checkStateVersion")
    .addConditionalEdges("checkStateVersion", (s: EState) => (s.voided ? END : "execute"), ["execute", END])
    .addEdge("execute", "verify")
    .addEdge("verify", "retainOutcome")
    .addEdge("retainOutcome", END)
    .compile();
}

export async function execute(
  deps: RunDeps,
  proposal: Proposal,
  decision: ApprovalDecision,
  symptoms: string[],
  by: "agents" | "human" = "agents",
): Promise<ExecutionResult> {
  const s = await buildExecuteGraph(deps).invoke({ proposal, decision, symptoms, by }, { recursionLimit: 20 });
  return {
    voided: s.voided ?? undefined,
    applied: s.applied,
    cleared: s.cleared.length > 0,
    note: s.note,
    verification: s.verification ?? undefined,
    learned: s.learned ?? undefined,
  };
}
