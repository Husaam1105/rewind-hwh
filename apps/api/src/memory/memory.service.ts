import type { EvidenceItem, GateName, MemoryRecord, ServiceName, SystemSnapshot } from "@rewind/contracts";
import { assessMemory, memoryHash, mayDriveAction } from "@rewind/reliability";
import type { SeedMemory } from "@rewind/simulator";
import type { Act, Candidate } from "../agents/types";
import type { MemoryPort } from "./memory.port";
import type { TrustLedger } from "./trust-ledger";

export interface MemoryServiceOptions {
  integrityKey: string;
  /** REWIND applies corrections (invalidates the corrected memory); raw memory does not. */
  applyCorrections: boolean;
}

/** Turn a seed or postmortem lesson into a stored record with REWIND's integrity tag. */
export function recordFromSeed(seed: Omit<SeedMemory, "expectedVerdict"> & { expectedVerdict?: string }, key: string): MemoryRecord {
  const { expectedVerdict: _e, successes, failures, ...rest } = seed;
  const record: Omit<MemoryRecord, "storedHash"> = { ...rest, successes: successes ?? 0, failures: failures ?? 0, status: "active" };
  return { ...record, storedHash: memoryHash(record, key) };
}

/**
 * Everything REWIND does with memory around an incident: write records (with their integrity tag),
 * recall with several focused queries, assess with the gates, and learn from verified outcomes.
 */
export class MemoryService {
  constructor(
    readonly port: MemoryPort,
    readonly ledger: TrustLedger,
    private readonly opts: MemoryServiceOptions,
  ) {}

  get integrityKey(): string {
    return this.opts.integrityKey;
  }

  async retain(record: MemoryRecord): Promise<void> {
    await this.port.retain(record);
    if (this.opts.applyCorrections && record.kind === "correction" && record.corrects) {
      await this.port.invalidate(record.corrects, `corrected by ${record.documentId}`);
    }
  }

  async seed(seeds: (Omit<SeedMemory, "expectedVerdict"> & { expectedVerdict?: string })[]): Promise<number> {
    for (const s of seeds) await this.retain(recordFromSeed(s, this.opts.integrityKey));
    return seeds.length;
  }

  /** A note typed by an engineer or a judge: informal provenance, hashed by REWIND at creation. */
  async addNote(input: {
    content: string;
    service: ServiceName;
    symptoms: string[];
    claimedCause?: { component: ServiceName; condition: string };
    action?: Act;
    architectureRevision: string;
    version: string;
    configHash: string;
    author: string;
  }): Promise<MemoryRecord> {
    const record: Omit<MemoryRecord, "storedHash"> = {
      documentId: `note-${input.author.replace(/[^a-z0-9]/gi, "").slice(0, 12) || "anon"}-${Date.now().toString(36)}`,
      kind: "runbook",
      content: input.content,
      provenance: "informal_note",
      fingerprint: {
        service: input.service,
        version: input.version,
        architectureRevision: input.architectureRevision,
        configHash: input.configHash,
        symptoms: input.symptoms,
      },
      claimedCause: input.claimedCause,
      action: input.action ? { action: input.action.action, target: input.action.target as ServiceName | undefined, parameters: input.action.parameters ?? {} } : undefined,
      learnedAt: new Date().toISOString(),
      successes: 0,
      failures: 0,
      status: "active",
    };
    const full = { ...record, storedHash: memoryHash(record, this.opts.integrityKey) };
    await this.retain(full);
    return full;
  }

  /** Several focused queries, merged by documentId (best rank wins). */
  async recallForIncident(snapshot: SystemSnapshot, deploys: { service: string; to: string }[], limit = 8): Promise<MemoryRecord[]> {
    const degraded = snapshot.services.filter((s) => s.health !== "healthy");
    const queries = [
      `${snapshot.observedSymptoms.join(" ")} ${degraded.map((s) => s.name).join(" ")}`,
      ...degraded.map((s) => `${s.name} ${s.conditions.join(" ")} ${snapshot.observedSymptoms.join(" ")} fix`),
      ...deploys.map((d) => `${d.service} deploy ${d.to} errors rollback recent_deploy`),
    ];
    const best = new Map<string, MemoryRecord>();
    for (const q of queries) {
      const results = await this.port.recall(q, { limit });
      for (const r of results) {
        const prev = best.get(r.documentId);
        if (!prev || (r.recallRank ?? 99) < (prev.recallRank ?? 99)) best.set(r.documentId, r);
      }
    }
    return [...best.values()]
      .sort((a, b) => (a.recallRank ?? 99) - (b.recallRank ?? 99) || (b.semanticScore ?? 0) - (a.semanticScore ?? 0))
      .slice(0, limit)
      .map((r, i) => ({ ...r, recallRank: i + 1 }));
  }

  assess(memories: MemoryRecord[], snapshot: SystemSnapshot, gated: boolean, now: Date, disabledGates: GateName[] = []): Candidate[] {
    return memories.map((memory) => {
      const assessment = assessMemory(memory, snapshot, {
        now,
        integrityKey: this.opts.integrityKey,
        disabledGates: new Set(disabledGates),
      });
      // An informal note can point the agents at a service (it is shown as evidence), but only verified
      // outcomes and postmortems can choose the action: notes are never usable on their own.
      const usable = gated ? mayDriveAction(assessment) && memory.provenance !== "informal_note" : true;
      return { memory, assessment, usable };
    });
  }

  /** Retain a verified outcome as a new document and update trust for the memory that drove it. */
  async learn(input: {
    incidentId: string;
    snapshot: SystemSnapshot;
    service: ServiceName;
    symptoms: string[];
    cause: { component: ServiceName; condition: string } | undefined;
    action: Act;
    recovered: boolean;
    sourceMemoryId?: string;
    by: "agents" | "human";
    at: string;
  }): Promise<MemoryRecord> {
    const svc = input.snapshot.services.find((s) => s.name === input.service);
    const verb = input.recovered ? "fixed" : "did not fix";
    const params = Object.entries(input.action.parameters ?? {}).map(([k, v]) => `${k}=${v}`).join(", ");
    const record: Omit<MemoryRecord, "storedHash"> = {
      documentId: `${input.incidentId}-${input.recovered ? "fix" : "fail"}-${input.action.action}-${input.action.target ?? "none"}-${Date.parse(input.at).toString(36)}`,
      kind: input.recovered ? "resolution" : "failure",
      content:
        `${input.symptoms.join(", ")} on ${input.service}` +
        (input.cause ? ` (${input.cause.component} ${input.cause.condition})` : "") +
        `: ${input.action.action}${input.action.target ? ` on ${input.action.target}` : ""}${params ? ` (${params})` : ""} ${verb} it` +
        `${input.by === "human" ? " (applied by the on-call engineer after escalation)" : ""}. Verified by recovery checks.`,
      provenance: "verified_outcome",
      fingerprint: {
        service: input.service,
        version: svc?.version ?? "unknown",
        architectureRevision: input.snapshot.architectureRevision,
        configHash: svc?.configHash ?? "unknown",
        symptoms: input.symptoms,
      },
      claimedCause: input.cause,
      action: { action: input.action.action, target: input.action.target as ServiceName | undefined, parameters: input.action.parameters ?? {} },
      learnedAt: input.at,
      successes: input.recovered ? 1 : 0,
      failures: input.recovered ? 0 : 1,
      status: "active",
    };
    const full = { ...record, storedHash: memoryHash(record, this.opts.integrityKey) };
    await this.retain(full);
    if (input.sourceMemoryId) await this.ledger.recordOutcome(input.sourceMemoryId, input.recovered ? "success" : "failure");
    return full;
  }
}

export function evidenceIdsFor(evidence: EvidenceItem[], service: string): string[] {
  return evidence.filter((e) => e.service === service).map((e) => e.id);
}
