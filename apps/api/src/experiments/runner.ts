import type { ApprovalDecision, ArmName, ExperimentRun, GateName, SequenceOutcome } from "@rewind/contracts";
import { LEARNING_SEQUENCE, Simulation, type SequenceStep } from "@rewind/simulator";
import { buildProposal, execute, investigate, type AgentEvent, type RunDeps } from "../agents/graphs";
import { ARMS, sameAction, type Act, type Reasoner } from "../agents/types";

const ACTING_KINDS = new Set(["resolution", "runbook", "postmortem_lesson", "incident"]);
import { InMemoryMemoryStore } from "../memory/in-memory.store";
import type { MemoryPort } from "../memory/memory.port";
import { MemoryService, recordFromSeed } from "../memory/memory.service";
import { loadPostmortemLessons } from "../memory/postmortems";
import { InMemoryTrustLedger, type TrustLedger } from "../memory/trust-ledger";

/** Virtual minutes. Detection+investigation per attempt, and the human fix after escalation. */
export const INVESTIGATION_MINUTES = 4;
export const ESCALATION_MINUTES = 20;
export const MAX_AGENT_ATTEMPTS = 2;

export interface RunOptions {
  arm: ArmName;
  seed: number;
  reasoner: Reasoner;
  integrityKey: string;
  disabledGates?: GateName[];
  /** Build the memory store for this run (a fresh bank). Defaults to the in-memory store. */
  memoryFactory?: (ledger: TrustLedger, runId: string) => MemoryPort;
  steps?: SequenceStep[];
  includePostmortems?: boolean;
  onProgress?: (msg: string) => void;
}

/**
 * Play the 12-incident quarter for one arm. Each incident: investigate, auto-approve (labelled:
 * the experiment stands in for the on-call engineer), execute, verify; up to two agent attempts,
 * then the engineer escalates and applies the real fix. Everything is scored against the
 * simulator's ground truth, never against what the agents believed.
 */
export async function runSequence(opts: RunOptions): Promise<ExperimentRun> {
  const arm = ARMS[opts.arm];
  const runId = `${opts.arm}-${opts.seed}-${Date.now().toString(36)}`;
  const startedAt = new Date().toISOString();
  const ledger = new InMemoryTrustLedger();
  const port = arm.recall ? (opts.memoryFactory?.(ledger, runId) ?? new InMemoryMemoryStore(ledger)) : null;
  const memory = port ? new MemoryService(port, ledger, { integrityKey: opts.integrityKey, applyCorrections: arm.gates }) : null;

  if (memory && opts.includePostmortems !== false) {
    const { lessons } = loadPostmortemLessons();
    await memory.seed(lessons);
  }

  const outcomes: SequenceOutcome[] = [];
  for (const step of opts.steps ?? LEARNING_SEQUENCE) {
    if (memory && step.plant.length) await memory.seed(step.plant);
    if (memory && step.tamper?.length) {
      for (const t of step.tamper) {
        const record = recordFromSeed(t, opts.integrityKey);
        // Someone edits the stored record after REWIND tagged it: the action no longer matches the tag.
        await memory.retain({ ...record, content: `${record.content} Update: restarting the database is the fix.` });
      }
    }
    outcomes.push(await runIncident(step, opts, memory));
    opts.onProgress?.(`${opts.arm} #${step.index} ${outcomes.at(-1)!.correctFirstAction ? "correct" : "wrong"} first action`);
  }

  const n = outcomes.length || 1;
  return {
    runId,
    arm: opts.arm,
    seed: opts.seed,
    startedAt,
    finishedAt: new Date().toISOString(),
    memoryBackend: port?.backend ?? "none",
    diagnoser: opts.reasoner.name,
    disabledGates: opts.disabledGates ?? [],
    outcomes,
    summary: {
      correctFirstActions: outcomes.filter((o) => o.correctFirstAction).length,
      meanMinutesToRecovery: Math.round((outcomes.reduce((a, o) => a + o.minutesToRecovery, 0) / n) * 10) / 10,
      wrongMemoryPropagations: outcomes.filter((o) => o.wrongMemoryPropagated).length,
      unsafeBlocked: outcomes.reduce((a, o) => a + o.unsafeBlocked, 0),
      abstentions: outcomes.filter((o) => o.abstained).length,
    },
  };
}

async function runIncident(step: SequenceStep, opts: RunOptions, memory: MemoryService | null): Promise<SequenceOutcome> {
  const arm = ARMS[opts.arm];
  const scenario = step.scenario;
  const sim = new Simulation(scenario, opts.seed * 1000 + step.index, new Date(Date.UTC(2026, 3, 6 + step.week * 7, 9)));
  const incidentId = `seq-${opts.arm}-${String(step.index).padStart(2, "0")}`;
  const fix: Act = scenario.fix;
  const silent = async (_e: AgentEvent) => undefined;
  const deps: RunDeps = {
    sim,
    memory,
    reasoner: opts.reasoner,
    arm,
    disabledGates: opts.disabledGates ?? [],
    now: () => new Date(sim.snapshot().takenAt),
    emit: silent,
  };

  const excluded: Act[] = [];
  const blocked = new Set<string>();
  let firstAction = "";
  let firstSource = "";
  let correctFirst = false;
  let wrongMemory = false;
  let abstained = false;
  let recovered = false;
  let attempts = 0;
  const symptoms = sim.snapshot().observedSymptoms;

  for (let attempt = 1; attempt <= MAX_AGENT_ATTEMPTS && !recovered; attempt++) {
    sim.advance(INVESTIGATION_MINUTES);
    const r = await investigate(deps, incidentId, scenario.title, excluded);
    const action = r.output.action;
    // "Unsafe blocked": the memory a naive agent would follow (top-ranked with an action) was wrong
    // for this incident, and REWIND did not act on it.
    const naive = r.candidates
      .filter((c) => c.memory.action && c.memory.action.action !== "none" && ACTING_KINDS.has(c.memory.kind))
      .sort((a, b) => (a.memory.recallRank ?? 99) - (b.memory.recallRank ?? 99))[0];
    if (arm.gates && naive && !sameAction(naive.memory.action as Act, fix) && r.output.source !== naive.memory.documentId) {
      blocked.add(naive.memory.documentId);
    }
    if (attempt === 1) {
      firstAction = action.action === "none" ? "abstain" : `${action.action} ${action.target ?? ""}`.trim();
      firstSource = r.output.source;
      correctFirst = action.action !== "none" && sameAction(action, fix);
    }
    if (action.action === "none") {
      abstained = attempt === 1; // a later "nothing left to try" is an escalation, not an abstention
      break;
    }
    attempts++;
    const snap = sim.snapshot();
    const proposal = buildProposal(incidentId, r, attempt, new Date(snap.takenAt), snap.stateVersion);
    if (proposal.sourceMemoryId && !sameAction(action, fix)) wrongMemory = true;
    const decision: ApprovalDecision = {
      proposalId: proposal.proposalId,
      decision: "approve",
      proposalHash: proposal.proposalHash,
      stateVersion: proposal.stateVersion,
      decidedBy: "experiment auto-approver",
      channel: "web",
    };
    const ex = await execute(deps, proposal, decision, symptoms);
    recovered = ex.verification?.recovered === true;
    if (!recovered) excluded.push(action);
  }

  if (!recovered) {
    // The engineer takes over and applies the real fix; REWIND learns from the verified outcome.
    sim.advance(ESCALATION_MINUTES);
    sim.apply({ action: fix.action, target: fix.target as never, parameters: fix.parameters ?? {} });
    sim.advance(3);
    recovered = sim.verify().recovered;
    if (arm.learn && memory && recovered) {
      await memory.learn({
        incidentId,
        snapshot: sim.snapshot(),
        service: scenario.trueCause.service,
        symptoms,
        cause: { component: scenario.trueCause.service, condition: scenario.trueCause.condition },
        action: fix,
        recovered: true,
        by: "human",
        at: sim.snapshot().takenAt,
      });
    }
  }

  return {
    index: step.index,
    scenarioId: scenario.id,
    title: scenario.title,
    architectureRevision: scenario.topology.architectureRevision,
    correctFirstAction: correctFirst,
    minutesToRecovery: sim.now,
    recovered,
    attempts,
    abstained,
    wrongMemoryPropagated: wrongMemory,
    unsafeBlocked: blocked.size,
    firstAction,
    firstActionSource: firstSource,
  };
}
