import type { ActionName, ArmName, Diagnosis, EvidenceItem, MemoryAssessment, MemoryRecord, SystemSnapshot } from "@rewind/contracts";

/** An action as agents handle it (memory actions may omit parameters). Parsed strictly at the proposal boundary. */
export interface Act {
  action: ActionName;
  target?: string;
  parameters?: Record<string, string | number | boolean>;
}

/** How an arm uses memory. The live product always runs as "rewind". */
export interface ArmConfig {
  arm: ArmName;
  recall: boolean; // no_memory: false
  gates: boolean; // raw_memory: false (memories used as recalled)
  learn: boolean; // retain outcomes and update trust
}

export const ARMS: Record<ArmName, ArmConfig> = {
  no_memory: { arm: "no_memory", recall: false, gates: false, learn: false },
  raw_memory: { arm: "raw_memory", recall: true, gates: false, learn: true },
  rewind: { arm: "rewind", recall: true, gates: true, learn: true },
};

/** A recalled memory as the diagnosis step sees it. */
export interface Candidate {
  memory: MemoryRecord;
  assessment: MemoryAssessment | null; // null when gates are off
  /** May this memory drive an action? (rewind: trusted/supporting; raw: always) */
  usable: boolean;
}

export interface DiagnoseInput {
  incidentTitle: string;
  evidence: EvidenceItem[];
  snapshot: SystemSnapshot;
  recentDeploys: { service: string; from: string; to: string }[];
  candidates: Candidate[];
  /** Actions already tried in this incident (or vetoed); never propose them again. */
  excluded: Act[];
  gated: boolean;
}

export interface DiagnoseOutput {
  diagnosis: Diagnosis;
  action: Act;
  rollbackPlan: string;
  /** documentId of the memory the action follows, or "baseline". */
  source: string;
  abstain?: { reason: string; nextChecks: string[] };
}

export interface Reasoner {
  readonly name: string;
  diagnose(input: DiagnoseInput): Promise<DiagnoseOutput>;
}

export function actionKey(a: Pick<Act, "action" | "target">): string {
  return `${a.action}:${a.target ?? "-"}`;
}

export function sameAction(a: Act, b: Act): boolean {
  if (actionKey(a) !== actionKey(b)) return false;
  const pa = a.parameters ?? {};
  const pb = b.parameters ?? {};
  const keys = new Set([...Object.keys(pa), ...Object.keys(pb)]);
  return [...keys].every((k) => pa[k] === pb[k]);
}

/**
 * A "supporting" memory may back an action only when live evidence agrees: the service it blames is
 * degraded now. Trusted memories stand on their own. One rule for every diagnoser.
 */
export function agreesWithEvidence(c: Candidate, snapshot: SystemSnapshot): boolean {
  if (c.assessment?.verdict !== "supporting") return true;
  const blamed = c.memory.claimedCause?.component ?? c.memory.action?.target;
  return snapshot.services.some((s) => s.name === blamed && s.health !== "healthy");
}

/**
 * Actions not to propose: already tried here, or a verified failure in memory. Asymmetric trust: a
 * memory needs trust to *drive* an action, but a verified failure that is only context (e.g. from an
 * older architecture) may still *block* one. Avoiding a known-bad action is cheap; repeating it is
 * not. Quarantined memories never count.
 */
export function knownBadActions(input: DiagnoseInput): Act[] {
  const failures = input.candidates.filter(
    (c) =>
      c.memory.kind === "failure" &&
      (c.usable || (input.gated && c.memory.provenance === "verified_outcome" && c.assessment?.verdict === "context_only")),
  );
  return [...input.excluded, ...failures.flatMap((c) => (c.memory.action ? [c.memory.action] : []))];
}

export function isKnownBad(a: Act, bad: Act[]): boolean {
  return bad.some((v) => sameAction(v, a) || (a.action === "restart_service" && actionKey(v) === actionKey(a)));
}
