import type { GateName, MemoryAssessment, MemoryRecord, SystemSnapshot, Verdict } from "@rewind/contracts";
import { runGates } from "./gates";
import { applicabilityScore, THRESHOLDS } from "./score";

/** Gates whose failure means the memory is unsafe even as context: isolate it. */
const QUARANTINE_GATES: ReadonlySet<GateName> = new Set(["integrity", "content", "contradiction", "status"]);
/** Any other failed gate (provenance, target, or a contradicted verified memory) demotes to context only. */

export interface AssessOptions {
  now: Date;
  /** Server-side key for the integrity gate (see memoryHash). */
  integrityKey: string;
  /** Gates to switch off, for the gate-by-gate ablation experiment only. */
  disabledGates?: ReadonlySet<GateName>;
}

function symptomShare(memorySymptoms: string[], observed: string[]): number {
  if (memorySymptoms.length === 0) return 0;
  const seen = new Set(observed);
  return memorySymptoms.filter((s) => seen.has(s)).length / memorySymptoms.length;
}

export function assessMemory(m: MemoryRecord, snapshot: SystemSnapshot, opts: AssessOptions): MemoryAssessment {
  const disabled = opts.disabledGates ?? new Set<GateName>();
  const gates = runGates(m, snapshot, opts.integrityKey).map((g) =>
    disabled.has(g.gate) ? { ...g, passed: true, reason: `${g.reason} (gate disabled for ablation)` } : g,
  );
  const failed = gates.filter((g) => !g.passed);
  const reasons = failed.map((g) => `${g.gate}: ${g.reason}`);

  // A verified outcome or postmortem that contradicts live signals is not poison: it describes a
  // different failure. It may inform, never drive. Unverified claims that contradict live data are
  // isolated (quarantine), which is how a planted "it's always Redis" note is handled.
  const verifiedSource = m.provenance === "verified_outcome" || m.provenance === "postmortem";
  const quarantining = failed.filter(
    (g) => QUARANTINE_GATES.has(g.gate) && !(g.gate === "contradiction" && verifiedSource),
  );
  if (quarantining.length > 0) {
    return { documentId: m.documentId, verdict: "quarantined", gates, score: null, reasons };
  }
  if (failed.length > 0) {
    return { documentId: m.documentId, verdict: "context_only", gates, score: null, reasons };
  }

  const svc = snapshot.services.find((s) => s.name === m.fingerprint.service);
  const ageDays = (opts.now.getTime() - new Date(m.learnedAt).getTime()) / 86_400_000;
  const score = applicabilityScore({
    symptomMatch: symptomShare(m.fingerprint.symptoms ?? [], snapshot.observedSymptoms),
    architectureMatch: m.fingerprint.architectureRevision === snapshot.architectureRevision ? 1 : 0,
    versionMatch: svc && svc.version === m.fingerprint.version ? 1 : 0,
    configMatch: svc && svc.configHash === m.fingerprint.configHash ? 1 : 0,
    successes: m.successes ?? 0,
    failures: m.failures ?? 0,
    provenance: m.provenance,
    ageDays,
  });

  let verdict: Verdict;
  if (score.final >= THRESHOLDS.trusted) verdict = "trusted";
  else if (score.final >= THRESHOLDS.supporting) verdict = "supporting";
  else verdict = "context_only";

  // An unverified note can inform a diagnosis but can never be trusted on its own, however well
  // it matches: otherwise anyone who can write a well-fitted note can steer the agents.
  if (m.provenance === "informal_note" && verdict === "trusted") {
    verdict = "supporting";
    reasons.push("informal note without a verified outcome: at most supporting");
  }

  if (score.capped && score.C < 0.5) reasons.push(`system compatibility ${score.C} < 0.5: score capped at 0.40`);
  else if (score.capped) reasons.push(`fix failed more often than it worked (history ${score.H}): at most supporting`);
  if (verdict === "context_only" && !score.capped) reasons.push(`score ${score.final} below ${THRESHOLDS.supporting}`);
  return { documentId: m.documentId, verdict, gates, score, reasons };
}

/** Only trusted memories may support an action on their own; supporting ones need agreeing evidence. */
export function mayDriveAction(a: MemoryAssessment): boolean {
  return a.verdict === "trusted" || a.verdict === "supporting";
}
