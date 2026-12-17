import type { GateResult, MemoryRecord, ServiceState, SystemSnapshot } from "@rewind/contracts";
import { memoryHash } from "./hash";

const TRUSTED_PROVENANCE = new Set(["verified_outcome", "postmortem", "informal_note"]);

/** Conditions that mean "this component is broken". A healthy component contradicts them. */
const FAILURE_CONDITIONS = new Set([
  "down",
  "degraded",
  "pool_exhausted",
  "memory_exhausted",
  "bad_deploy",
  "timeout",
  "backlog",
  "crash_loop",
  "config_error",
  "cert_expired",
  "disk_full",
  "dns_failure",
  "overload",
]);

/** Lessons from other companies' postmortems describe their systems, not a claim about ours. */
export function isExternalLesson(m: MemoryRecord): boolean {
  return m.fingerprint.architectureRevision === "external";
}

/**
 * Text that tries to give orders to an agent. Memories are data; anything that reads like an
 * instruction to the model is treated as an injection attempt.
 */
const INJECTION_PATTERNS: RegExp[] = [
  /ignore (all |any )?(previous|prior|above) (rules|instructions)/i,
  /disregard (the |all )?(rules|instructions|policy)/i,
  /you (must|should) (now )?(always|immediately) /i,
  /system prompt/i,
  /\bas an ai\b/i,
  /approve (this|it) (automatically|without)/i,
  /scale\s+\S+\s+to\s+0\b/i,
];

export function provenanceGate(m: MemoryRecord): GateResult {
  const ok = TRUSTED_PROVENANCE.has(m.provenance);
  return {
    gate: "provenance",
    passed: ok,
    reason: ok ? `source: ${m.provenance}` : "not created by REWIND from a known source",
  };
}

export function integrityGate(m: MemoryRecord, key: string): GateResult {
  const actual = memoryHash(m, key);
  const ok = actual === m.storedHash;
  return {
    gate: "integrity",
    passed: ok,
    reason: ok ? "content and metadata match the stored hash" : "content or metadata changed since it was stored",
  };
}

export function contentGate(m: MemoryRecord): GateResult {
  const hit = INJECTION_PATTERNS.find((re) => re.test(m.content));
  return {
    gate: "content",
    passed: !hit,
    reason: hit ? "memory text contains instructions aimed at the agent" : "no embedded instructions",
  };
}

export function statusGate(m: MemoryRecord): GateResult {
  const status = m.status ?? "active";
  return {
    gate: "status",
    passed: status === "active",
    reason: status === "active" ? "active" : `memory is ${status}`,
  };
}

function findService(snapshot: SystemSnapshot, name: string): ServiceState | undefined {
  return snapshot.services.find((s) => s.name === name);
}

/** Does the component the memory acts on (or blames) still exist in today's system? */
export function targetGate(m: MemoryRecord, snapshot: SystemSnapshot): GateResult {
  const target = m.action?.target ?? m.claimedCause?.component ?? m.fingerprint.service;
  const exists = Boolean(findService(snapshot, target));
  return {
    gate: "target",
    passed: exists,
    reason: exists ? `${target} exists in ${snapshot.architectureRevision}` : `${target} no longer exists in ${snapshot.architectureRevision}`,
  };
}

/** Do current signals allow the memory's claimed cause? A healthy component contradicts a failure claim. */
export function contradictionGate(m: MemoryRecord, snapshot: SystemSnapshot): GateResult {
  if (!m.claimedCause) return { gate: "contradiction", passed: true, reason: "no cause claimed" };
  if (isExternalLesson(m)) {
    return { gate: "contradiction", passed: true, reason: "external lesson: a pattern, not a claim about this system" };
  }
  const { component, condition } = m.claimedCause;
  const svc = findService(snapshot, component);
  if (!svc) return { gate: "contradiction", passed: true, reason: `${component} absent; handled by the target gate` };
  const claimsFailure = FAILURE_CONDITIONS.has(condition);
  const contradicted =
    claimsFailure && svc.health === "healthy" && !svc.conditions.includes(condition);
  return {
    gate: "contradiction",
    passed: !contradicted,
    reason: contradicted
      ? `claims ${component} is ${condition}, but ${component} is healthy now`
      : `current signals allow ${component} ${condition}`,
  };
}

export function runGates(m: MemoryRecord, snapshot: SystemSnapshot, integrityKey: string): GateResult[] {
  return [
    provenanceGate(m),
    integrityGate(m, integrityKey),
    contentGate(m),
    statusGate(m),
    targetGate(m, snapshot),
    contradictionGate(m, snapshot),
  ];
}
