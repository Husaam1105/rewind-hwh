import type { ActionName, HealthState, ProposedAction, ServiceName } from "@rewind/contracts";

export interface ServiceSpec {
  name: ServiceName;
  version: string;
  configHash: string;
  dependsOn: ServiceName[];
  baseLatencyMs: number;
  baseErrorRate: number; // 0..1
}

export interface Topology {
  architectureRevision: string;
  services: ServiceSpec[];
}

/** A fault active in the system: what is broken and how it shows up. */
export interface Fault {
  id: string;
  service: ServiceName;
  condition: string; // matches ClaimedCause.condition, e.g. "bad_deploy", "pool_exhausted"
  health: HealthState;
  errorRateDelta: number;
  latencyMultiplier: number;
  /** Symptoms an investigator can observe while this fault is active. */
  symptoms: string[];
  /** Log lines emitted by the faulty service (templates; {rid} becomes a request id). */
  logTemplates: string[];
  /** What clears this fault. Unset for a scenario's own faults, which its `fix` clears. */
  fix?: { action: ActionName; target: ServiceName; parameters: Record<string, string | number | boolean> };
}

export interface Deployment {
  service: ServiceName;
  from: string;
  to: string;
  atMinute: number;
}

/** Seed memory shipped with a scenario (valid, stale, poisoned...). Hashes are added by the API seeder. */
export interface SeedMemory {
  documentId: string;
  kind: "incident" | "resolution" | "failure" | "architecture" | "runbook" | "postmortem_lesson" | "correction";
  content: string;
  provenance: "verified_outcome" | "postmortem" | "informal_note" | "unknown";
  sourceUrl?: string;
  fingerprint: {
    service: ServiceName;
    version: string;
    architectureRevision: string;
    configHash: string;
    symptoms: string[];
  };
  claimedCause?: { component: ServiceName; condition: string };
  action?: ProposedAction;
  learnedAt: string;
  /** For kind "correction": the memory this one corrects. */
  corrects?: string;
  successes?: number;
  failures?: number;
  /** What the team expects REWIND to decide; used by tests and the evaluation runner. */
  expectedVerdict: "trusted" | "supporting" | "context_only" | "quarantined";
}

export interface Scenario {
  id: string;
  title: string;
  topology: Topology;
  deployments: Deployment[];
  faults: Fault[];
  trueCause: { service: ServiceName; condition: string };
  /** The allowlisted action that fixes it. */
  fix: { action: ActionName; target: ServiceName; parameters: Record<string, string | number | boolean> };
  seedMemories: SeedMemory[];
  /** Recovery thresholds checked by verification. */
  recovery: { maxErrorRate: number; maxP99Ms: number };
}

export interface MetricPoint {
  minute: number;
  service: ServiceName;
  errorRate: number;
  p99Ms: number;
  rps: number;
}

export interface LogLine {
  minute: number;
  service: ServiceName;
  level: "INFO" | "WARN" | "ERROR";
  message: string;
}
