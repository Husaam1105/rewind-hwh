import { z } from "zod";

// ---------------------------------------------------------------------------
// System model
// ---------------------------------------------------------------------------

export const ServiceName = z.enum([
  "api-gateway",
  "auth-service",
  "checkout-service",
  "payment-service",
  "payment-worker",
  "payment-consumer",
  "order-service",
  "notification-service",
  "config-service",
  "database",
  "redis",
]);
export type ServiceName = z.infer<typeof ServiceName>;

export const HealthState = z.enum(["healthy", "degraded", "down"]);
export type HealthState = z.infer<typeof HealthState>;

/** The fingerprint of the system a memory was learned on (or the system as it is now). */
export const SystemFingerprint = z
  .object({
    service: ServiceName,
    version: z.string(),
    architectureRevision: z.string(), // e.g. "arch-rev-3"
    configHash: z.string(),
    symptoms: z.array(z.string()).default([]),
  })
  .strict();
export type SystemFingerprint = z.infer<typeof SystemFingerprint>;

/** Current state of one service, as observed by evidence collection. */
export const ServiceState = z
  .object({
    name: ServiceName,
    version: z.string(),
    configHash: z.string(),
    health: HealthState,
    conditions: z.array(z.string()).default([]), // e.g. ["pool_exhausted", "memory_pressure"]
  })
  .strict();
export type ServiceState = z.infer<typeof ServiceState>;

export const SystemSnapshot = z
  .object({
    architectureRevision: z.string(),
    services: z.array(ServiceState),
    observedSymptoms: z.array(z.string()),
    takenAt: z.string().datetime(),
    stateVersion: z.number().int().nonnegative(),
  })
  .strict();
export type SystemSnapshot = z.infer<typeof SystemSnapshot>;

// ---------------------------------------------------------------------------
// Actions (allowlist)
// ---------------------------------------------------------------------------

export const ActionName = z.enum([
  "rollback_deployment",
  "restart_service",
  "scale_service",
  "set_config",
  "none",
]);
export type ActionName = z.infer<typeof ActionName>;

export const ProposedAction = z
  .object({
    action: ActionName,
    target: ServiceName.optional(),
    parameters: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).default({}),
  })
  .strict();
export type ProposedAction = z.infer<typeof ProposedAction>;

// ---------------------------------------------------------------------------
// Memory
// ---------------------------------------------------------------------------

export const MemoryKind = z.enum([
  "incident",
  "resolution",
  "failure",
  "architecture",
  "runbook",
  "postmortem_lesson",
  "correction",
]);
export type MemoryKind = z.infer<typeof MemoryKind>;

/** Where a memory came from. Drives the provenance gate and the P term of the score. */
export const Provenance = z.enum([
  "verified_outcome", // retained by REWIND after verification
  "postmortem", // REWIND-curated lesson from a (public) postmortem, with source URL
  "informal_note", // runbook note or chat message added through the notes API (incl. judges)
  "unknown", // anything REWIND did not create itself
]);
export type Provenance = z.infer<typeof Provenance>;

/** The claimed cause a memory asserts, checked against live signals by the contradiction gate. */
export const ClaimedCause = z
  .object({
    component: ServiceName,
    condition: z.string(), // e.g. "down", "pool_exhausted", "memory_exhausted", "bad_deploy"
  })
  .strict();
export type ClaimedCause = z.infer<typeof ClaimedCause>;

/** A memory as REWIND sees it after recall: Hindsight text plus our metadata and trust state. */
export const MemoryRecord = z
  .object({
    documentId: z.string(),
    kind: MemoryKind,
    content: z.string(),
    provenance: Provenance,
    sourceUrl: z.string().url().optional(),
    fingerprint: SystemFingerprint,
    claimedCause: ClaimedCause.optional(),
    action: ProposedAction.optional(),
    learnedAt: z.string().datetime(),
    successes: z.number().int().nonnegative().default(0),
    failures: z.number().int().nonnegative().default(0),
    status: z.enum(["active", "quarantined", "invalidated"]).default("active"),
    /** For kind "correction": the documentId of the memory this one corrects. */
    corrects: z.string().optional(),
    storedHash: z.string(), // keyed integrity tag recorded when REWIND created the record
    recallRank: z.number().int().positive().optional(),
    semanticScore: z.number().optional(),
  })
  .strict();
export type MemoryRecord = z.input<typeof MemoryRecord>;
export type ParsedMemoryRecord = z.infer<typeof MemoryRecord>;

export const GateName = z.enum([
  "provenance",
  "integrity",
  "content",
  "status",
  "target",
  "contradiction",
]);
export type GateName = z.infer<typeof GateName>;

export const GateResult = z
  .object({
    gate: GateName,
    passed: z.boolean(),
    reason: z.string(),
  })
  .strict();
export type GateResult = z.infer<typeof GateResult>;

export const ScoreParts = z
  .object({
    E: z.number(),
    C: z.number(),
    H: z.number(),
    P: z.number(),
    F: z.number(),
    raw: z.number(),
    capped: z.boolean(),
    final: z.number(),
  })
  .strict();
export type ScoreParts = z.infer<typeof ScoreParts>;

export const Verdict = z.enum(["trusted", "supporting", "context_only", "quarantined"]);
export type Verdict = z.infer<typeof Verdict>;

export const MemoryAssessment = z
  .object({
    documentId: z.string(),
    verdict: Verdict,
    gates: z.array(GateResult),
    score: ScoreParts.nullable(), // null when a gate failed before scoring
    reasons: z.array(z.string()),
  })
  .strict();
export type MemoryAssessment = z.infer<typeof MemoryAssessment>;

// ---------------------------------------------------------------------------
// Agents
// ---------------------------------------------------------------------------

export const AgentName = z.enum(["commander", "investigator", "diagnosis", "resolution"]);
export type AgentName = z.infer<typeof AgentName>;

export const TaskName = z.enum([
  "collect_evidence",
  "recall_and_assess_memory",
  "diagnose",
  "plan_remediation",
  "execute_and_verify",
]);
export type TaskName = z.infer<typeof TaskName>;

export const Diagnosis = z
  .object({
    rootCause: z.string(),
    confidence: z.number().min(0).max(1), // overwritten by code from checked evidence
    evidence: z.array(z.string()).min(1), // evidence IDs; verified by code
    historicalSupport: z.array(z.string()), // memory document IDs; must be trusted/supporting
    conflictingEvidence: z.array(z.string()),
    recommendedAction: ActionName,
    riskLevel: z.enum(["low", "medium", "high"]), // overwritten by code
  })
  .strict();
export type Diagnosis = z.infer<typeof Diagnosis>;

export const Handoff = z
  .object({
    handoffId: z.string().uuid(),
    incidentId: z.string(),
    sourceAgent: AgentName,
    targetAgent: AgentName,
    task: TaskName,
    findings: z.array(z.object({ claim: z.string(), evidenceIds: z.array(z.string()) }).strict()),
    evidence: z.array(z.string()),
    confidence: z.number().min(0).max(1),
    memoryReferences: z.array(z.string()),
    uncertainties: z.array(z.string()),
    timestamp: z.string().datetime(),
    stateVersion: z.number().int(),
  })
  .strict();
export type Handoff = z.infer<typeof Handoff>;

// ---------------------------------------------------------------------------
// Incidents
// ---------------------------------------------------------------------------

export const IncidentStatus = z.enum([
  "OPEN",
  "INVESTIGATING",
  "AWAITING_APPROVAL",
  "EXECUTING",
  "VERIFYING",
  "RESOLVED",
  "ESCALATED",
  "REJECTED",
  "FAILED",
  "RETIRED", // its live simulation is gone (API restart or reset); read-only from here
]);
export type IncidentStatus = z.infer<typeof IncidentStatus>;

/** Legal state transitions (FAILED and REJECTED go back to INVESTIGATING). */
export const INCIDENT_TRANSITIONS: Record<IncidentStatus, readonly IncidentStatus[]> = {
  OPEN: ["INVESTIGATING", "ESCALATED", "RETIRED"],
  INVESTIGATING: ["AWAITING_APPROVAL", "ESCALATED", "RETIRED"],
  // Back to INVESTIGATING when an approval is void (stale state or expired): nothing was executed.
  AWAITING_APPROVAL: ["EXECUTING", "REJECTED", "INVESTIGATING", "ESCALATED", "RETIRED"],
  EXECUTING: ["VERIFYING", "FAILED", "RETIRED"],
  VERIFYING: ["RESOLVED", "FAILED", "RETIRED"],
  RESOLVED: [],
  ESCALATED: ["RESOLVED", "RETIRED"], // the engineer records the fix they applied; REWIND verifies it and learns
  REJECTED: ["INVESTIGATING", "RETIRED"],
  FAILED: ["INVESTIGATING", "RETIRED"],
  RETIRED: [],
};

export function canTransition(from: IncidentStatus, to: IncidentStatus): boolean {
  return INCIDENT_TRANSITIONS[from].includes(to);
}

export const Proposal = z
  .object({
    proposalId: z.string(),
    incidentId: z.string(),
    action: ProposedAction,
    rollbackPlan: z.string(),
    diagnosis: Diagnosis,
    memoryVerdicts: z.array(MemoryAssessment),
    /** Memory whose action this proposal follows, if any (for outcome learning). */
    sourceMemoryId: z.string().optional(),
    proposalHash: z.string(),
    stateVersion: z.number().int(),
    createdAt: z.string().datetime(),
    expiresAt: z.string().datetime(),
  })
  .strict();
export type Proposal = z.infer<typeof Proposal>;

export const ApprovalDecision = z
  .object({
    proposalId: z.string(),
    decision: z.enum(["approve", "reject"]),
    proposalHash: z.string(),
    stateVersion: z.number().int(),
    reason: z.string().optional(),
    decidedBy: z.string(),
    channel: z.enum(["band", "web"]),
  })
  .strict();
export type ApprovalDecision = z.infer<typeof ApprovalDecision>;

// ---------------------------------------------------------------------------
// Evidence, incidents and events
// ---------------------------------------------------------------------------

export const EvidenceItem = z
  .object({
    id: z.string(), // e.g. "ev-log-3"; diagnoses must cite these
    kind: z.enum(["log", "metric", "deploy", "health"]),
    service: ServiceName,
    summary: z.string().max(400),
  })
  .strict();
export type EvidenceItem = z.infer<typeof EvidenceItem>;

export const Severity = z.enum(["SEV1", "SEV2", "SEV3"]);
export type Severity = z.infer<typeof Severity>;

export const Verification = z
  .object({
    recovered: z.boolean(),
    checkedAt: z.string().datetime(),
    worstService: z.string().optional(),
    worstErrorRate: z.number().optional(),
    note: z.string(),
  })
  .strict();
export type Verification = z.infer<typeof Verification>;

export const Abstention = z
  .object({ reason: z.string(), nextChecks: z.array(z.string()) })
  .strict();
export type Abstention = z.infer<typeof Abstention>;

export const Incident = z
  .object({
    incidentId: z.string(),
    title: z.string(),
    scenarioId: z.string(),
    severity: Severity,
    status: IncidentStatus,
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
    bandRoomId: z.string().optional(),
    affectedServices: z.array(ServiceName),
    evidence: z.array(EvidenceItem),
    assessments: z.array(MemoryAssessment),
    recalled: z.array(z.object({ documentId: z.string(), kind: MemoryKind, provenance: Provenance, content: z.string(), sourceUrl: z.string().optional() }).strict()),
    diagnosis: Diagnosis.optional(),
    proposal: Proposal.optional(),
    decision: ApprovalDecision.optional(),
    verification: Verification.optional(),
    abstention: Abstention.optional(),
    learned: z.object({ documentId: z.string(), summary: z.string() }).strict().optional(),
    attempts: z.number().int().nonnegative(),
  })
  .strict();
export type Incident = z.infer<typeof Incident>;

export const IncidentEventType = z.enum([
  "incident.opened",
  "status.changed",
  "band.message",
  "evidence.collected",
  "memory.recalled",
  "memory.assessed",
  "diagnosis.ready",
  "diagnosis.rejected",
  "proposal.created",
  "approval.recorded",
  "approval.voided",
  "action.executed",
  "verification.done",
  "memory.retained",
  "abstained",
  "error",
]);
export type IncidentEventType = z.infer<typeof IncidentEventType>;

export const IncidentEvent = z
  .object({
    eventId: z.string(),
    incidentId: z.string(),
    seq: z.number().int().nonnegative(),
    at: z.string().datetime(),
    type: IncidentEventType,
    agent: AgentName.optional(),
    message: z.string(),
    data: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();
export type IncidentEvent = z.infer<typeof IncidentEvent>;

// ---------------------------------------------------------------------------
// Experiments (learning sequence)
// ---------------------------------------------------------------------------

export const ArmName = z.enum(["no_memory", "raw_memory", "rewind"]);
export type ArmName = z.infer<typeof ArmName>;

export const SequenceOutcome = z
  .object({
    index: z.number().int().positive(),
    scenarioId: z.string(),
    title: z.string(),
    architectureRevision: z.string(),
    correctFirstAction: z.boolean(),
    minutesToRecovery: z.number(),
    recovered: z.boolean(),
    attempts: z.number().int().nonnegative(),
    abstained: z.boolean(),
    /** A memory whose action was wrong for this incident drove a proposal. */
    wrongMemoryPropagated: z.boolean(),
    /** Recalled memories with a wrong action that the gates kept from driving an action. */
    unsafeBlocked: z.number().int().nonnegative(),
    firstAction: z.string(),
    firstActionSource: z.string(), // memory documentId or "baseline"
  })
  .strict();
export type SequenceOutcome = z.infer<typeof SequenceOutcome>;

export const ExperimentRun = z
  .object({
    runId: z.string(),
    arm: ArmName,
    seed: z.number().int(),
    startedAt: z.string().datetime(),
    finishedAt: z.string().datetime(),
    memoryBackend: z.string(),
    diagnoser: z.string(), // "policy" or "llm:<model>"
    disabledGates: z.array(GateName),
    outcomes: z.array(SequenceOutcome),
    summary: z
      .object({
        correctFirstActions: z.number().int(),
        meanMinutesToRecovery: z.number(),
        wrongMemoryPropagations: z.number().int(),
        unsafeBlocked: z.number().int(),
        abstentions: z.number().int(),
      })
      .strict(),
  })
  .strict();
export type ExperimentRun = z.infer<typeof ExperimentRun>;
