import type { Diagnosis } from "@rewind/contracts";
import { actionKey, agreesWithEvidence, isKnownBad, knownBadActions, sameAction, type DiagnoseInput, type DiagnoseOutput } from "./types";

export interface ValidationResult {
  ok: boolean;
  problems: string[];
  /** The diagnosis with confidence and risk recomputed by code. */
  diagnosis: Diagnosis;
}

const HIGH_RISK_TARGETS = new Set(["database", "redis", "api-gateway", "config-service"]);

/**
 * The model proposes; code decides. Every cited evidence ID must exist, every cited memory must be
 * one this run may act on, the action must target a live service and must not repeat an excluded
 * action or a verified failure. A supporting memory counts only when live evidence agrees. Confidence and risk are recomputed here and overwrite whatever was proposed.
 */
export function validateDiagnosis(out: DiagnoseOutput, input: DiagnoseInput): ValidationResult {
  const problems: string[] = [];
  const evidenceIds = new Set(input.evidence.map((e) => e.id));
  const usable = new Map(input.candidates.filter((c) => c.usable).map((c) => [c.memory.documentId, c]));
  const isAbstain = out.action.action === "none";

  const citedEvidence = out.diagnosis.evidence.filter((id) => id !== "none");
  for (const id of citedEvidence) if (!evidenceIds.has(id)) problems.push(`cites unknown evidence ${id}`);
  if (!isAbstain && citedEvidence.length === 0) problems.push("an action needs at least one piece of evidence");
  for (const id of out.diagnosis.historicalSupport) {
    if (!usable.has(id)) problems.push(`cites memory ${id}, which may not support an action`);
    else if (input.gated && !agreesWithEvidence(usable.get(id)!, input.snapshot)) {
      problems.push(`cites supporting memory ${id}, but the service it blames is healthy now`);
    }
  }
  if (!isAbstain) {
    if (!out.action.target) problems.push("action has no target");
    // Raw-memory runs may act on a service that no longer exists (that is the failure they demonstrate).
    else if (input.gated && !input.snapshot.services.some((s) => s.name === out.action.target)) {
      problems.push(`target ${out.action.target} does not exist in ${input.snapshot.architectureRevision}`);
    }
    if (input.excluded.some((x) => sameAction(x, out.action))) problems.push("repeats an action that already failed");
    else if (input.gated && isKnownBad(out.action, knownBadActions(input))) problems.push(`${actionKey(out.action)} is known not to work (verified failure in memory)`);
  }
  if (out.diagnosis.recommendedAction !== out.action.action) problems.push("recommendedAction does not match the action");

  // Confidence from checked facts only.
  const targetDegraded = input.snapshot.services.some((s) => s.name === out.action.target && s.health !== "healthy");
  const supports = out.diagnosis.historicalSupport.map((id) => usable.get(id)).filter(Boolean);
  const trustedSupport = supports.some((c) => c?.assessment?.verdict === "trusted");
  let confidence = isAbstain ? 0.2 : 0.35;
  if (citedEvidence.length >= 2) confidence += 0.15;
  if (targetDegraded) confidence += 0.15;
  if (trustedSupport) confidence += 0.25;
  else if (supports.length) confidence += 0.1;
  if (out.diagnosis.conflictingEvidence.length) confidence -= 0.1;
  confidence = Math.max(0, Math.min(0.95, Math.round(confidence * 100) / 100));

  let riskLevel: Diagnosis["riskLevel"] = "medium";
  if (isAbstain) riskLevel = "low";
  else if (out.action.target && HIGH_RISK_TARGETS.has(out.action.target)) riskLevel = "high";
  else if (out.action.action === "rollback_deployment" || out.action.action === "scale_service") riskLevel = "low";
  if (!isAbstain && confidence < 0.5 && riskLevel === "low") riskLevel = "medium";

  return { ok: problems.length === 0, problems, diagnosis: { ...out.diagnosis, confidence, riskLevel } };
}
