import { actionKey, sameAction, type Act, type Candidate, type DiagnoseInput, type DiagnoseOutput, type Reasoner } from "./types";

const ACTING_KINDS = new Set(["resolution", "runbook", "postmortem_lesson", "incident"]);

/**
 * Deterministic diagnosis policy: what a careful on-call engineer would do with the same inputs.
 * Used when no LLM key is set, and as the reproducible diagnoser for the learning sequence.
 *
 * 1. Follow the best usable memory whose action is allowed now and not vetoed.
 *    - gated (REWIND): highest score; "supporting" memories only when live evidence agrees.
 *    - ungated (raw memory): the top-ranked recalled memory, as a naive agent would.
 * 2. A usable verified *failure* of an action vetoes that action (REWIND: also a context-only one).
 * 3. Otherwise the generic runbook: roll back a degraded service that was just deployed, else
 *    restart the most degraded service. If nothing is degraded, abstain.
 */
export class PolicyReasoner implements Reasoner {
  readonly name = "policy";

  async diagnose(input: DiagnoseInput): Promise<DiagnoseOutput> {
    const degraded = input.snapshot.services
      .filter((s) => s.health !== "healthy")
      .sort((a, b) => (a.health === "down" ? -1 : 0) - (b.health === "down" ? -1 : 0));
    const evidenceFor = (service?: string) =>
      input.evidence.filter((e) => !service || e.service === service).map((e) => e.id);

    const vetoed: Act[] = [...input.excluded];
    for (const c of input.candidates) {
      if (c.memory.kind !== "failure" || !c.memory.action) continue;
      // Asymmetric trust: a memory needs trust to *drive* an action, but a verified failure that is
      // only context (e.g. from an older architecture) may still *block* one. Avoiding a known-bad
      // action is cheap; repeating it is not. Quarantined memories never count.
      const verifiedContext =
        input.gated && c.memory.provenance === "verified_outcome" && c.assessment?.verdict === "context_only";
      if (c.usable || verifiedContext) vetoed.push(c.memory.action);
    }
    const isVetoed = (a: Act) =>
      vetoed.some((v) => sameAction(v, a) || (v.action === a.action && v.target === a.target && a.action === "restart_service"));

    const options = input.candidates.filter((c): c is Candidate & { memory: { action: Act } } => {
      if (!c.usable || !c.memory.action || !ACTING_KINDS.has(c.memory.kind)) return false;
      if (c.memory.action.action === "none") return false;
      if (isVetoed(c.memory.action)) return false;
      if (input.gated && c.assessment?.verdict === "supporting") {
        const blamed = c.memory.claimedCause?.component ?? c.memory.action.target;
        return degraded.some((d) => d.name === blamed);
      }
      return true;
    });
    const ordered = input.gated
      ? [...options].sort((a, b) => (b.assessment?.score?.final ?? 0) - (a.assessment?.score?.final ?? 0))
      : [...options].sort((a, b) => (a.memory.recallRank ?? 99) - (b.memory.recallRank ?? 99));

    const chosen = ordered[0];
    if (chosen) {
      const m = chosen.memory;
      const target = m.action.target ?? m.fingerprint.service;
      const cited = evidenceFor(m.claimedCause?.component ?? target);
      const evidence = cited.length ? cited : evidenceFor().slice(0, 3);
      return {
        diagnosis: {
          rootCause: m.claimedCause
            ? `${m.claimedCause.component} ${m.claimedCause.condition.replace("_", " ")} (matches ${m.documentId})`
            : `same failure as ${m.documentId}`,
          confidence: 0,
          evidence: evidence.length ? evidence : ["none"],
          historicalSupport: [m.documentId],
          conflictingEvidence: [],
          recommendedAction: m.action.action,
          riskLevel: "medium",
        },
        action: m.action,
        rollbackPlan: rollbackFor(m.action, input),
        source: m.documentId,
      };
    }

    const top = degraded[0];
    if (!top) {
      return abstain(input, "No service is degraded; the alert may be noise or the cause is outside the simulator.");
    }
    const deploy = input.recentDeploys.find((d) => degraded.some((s) => s.name === d.service));
    const baseline: Act = deploy
      ? { action: "rollback_deployment", target: deploy.service, parameters: { to: deploy.from } }
      : { action: "restart_service", target: top.name, parameters: {} };
    if (isVetoed(baseline)) {
      return abstain(input, `The generic fix (${actionKey(baseline)}) already failed or is known not to work.`);
    }
    const cause = deploy ? `${deploy.service} bad deploy ${deploy.to}` : `${top.name} ${top.conditions[0] ?? top.health}`;
    return {
      diagnosis: {
        rootCause: cause,
        confidence: 0,
        evidence: evidenceFor(baseline.target).length ? evidenceFor(baseline.target) : ["none"],
        historicalSupport: [],
        conflictingEvidence: [],
        recommendedAction: baseline.action,
        riskLevel: "medium",
      },
      action: baseline,
      rollbackPlan: rollbackFor(baseline, input),
      source: "baseline",
    };
  }
}

export function rollbackFor(a: Act, input: DiagnoseInput): string {
  switch (a.action) {
    case "rollback_deployment": {
      const d = input.recentDeploys.find((x) => x.service === a.target);
      return d ? `Redeploy ${a.target} ${d.to} if the rollback makes things worse.` : `Redeploy the previous ${a.target} build.`;
    }
    case "set_config":
      return `Restore the previous values of ${Object.keys(a.parameters ?? {}).join(", ") || "the changed keys"} on ${a.target}.`;
    case "scale_service":
      return `Scale ${a.target} back to its previous size.`;
    case "restart_service":
      return `No rollback needed; if errors persist, escalate.`;
    default:
      return "No action taken.";
  }
}

function abstain(input: DiagnoseInput, reason: string): DiagnoseOutput {
  const degraded = input.snapshot.services.filter((s) => s.health !== "healthy").map((s) => s.name);
  return {
    diagnosis: {
      rootCause: "undetermined",
      confidence: 0,
      evidence: input.evidence.slice(0, 2).map((e) => e.id).concat(input.evidence.length ? [] : ["none"]),
      historicalSupport: [],
      conflictingEvidence: [],
      recommendedAction: "none",
      riskLevel: "low",
    },
    action: { action: "none", parameters: {} },
    rollbackPlan: "No action taken.",
    source: "abstain",
    abstain: {
      reason,
      nextChecks: [
        ...degraded.map((s) => `Check ${s} logs and recent config changes`),
        "Check upstream dependencies and DNS",
        "Page the service owner",
      ],
    },
  };
}
