import { MemoryRecord as MemoryRecordSchema, type MemoryRecord } from "@rewind/contracts";
import type { RecallResult } from "@vectorize-io/hindsight-client";
import type { TrustEntry } from "./trust-ledger";

/** Metadata key holding the REWIND record. Versioned so the format can change mid-hackathon. */
export const RECORD_KEY = "rewind_record";
export const FORMAT_KEY = "rewind_format";
export const FORMAT_VERSION = "1";
/** Every REWIND document carries this tag, so recall can exclude anything else in the bank. */
export const REWIND_TAG = "rewind";
export const INVALIDATED_TAG = "status:invalidated";

/** Fields stored in Hindsight. Counters and status are REWIND's own state (see trust-ledger.ts). */
type StoredRecord = Omit<MemoryRecord, "successes" | "failures" | "status" | "recallRank" | "semanticScore">;

export interface RetainPayload {
  content: string;
  options: {
    documentId: string;
    timestamp: string;
    context: string;
    metadata: Record<string, string>;
    tags: string[];
    updateMode: "replace";
  };
}

export function tagsFor(r: MemoryRecord): string[] {
  return [
    REWIND_TAG,
    `kind:${r.kind}`,
    `provenance:${r.provenance}`,
    `service:${r.fingerprint.service}`,
    `arch:${r.fingerprint.architectureRevision}`,
  ];
}

/**
 * What Hindsight extracts facts from: the memory text plus one structured line, so a recall
 * phrased in terms of symptoms or services finds it even when the prose does not use them.
 */
export function retainText(r: MemoryRecord): string {
  const f = r.fingerprint;
  const parts = [
    `Service ${f.service} ${f.version} on ${f.architectureRevision}.`,
    (f.symptoms ?? []).length ? `Symptoms: ${(f.symptoms ?? []).join(", ")}.` : "",
    r.claimedCause ? `Cause: ${r.claimedCause.component} ${r.claimedCause.condition}.` : "",
    r.action ? `Action: ${r.action.action}${r.action.target ? ` on ${r.action.target}` : ""}.` : "",
  ].filter(Boolean);
  return `${r.content}\n${parts.join(" ")}`;
}

export function toRetainPayload(r: MemoryRecord): RetainPayload {
  const { successes: _s, failures: _f, status: _st, recallRank: _r, semanticScore: _sc, ...stored } = r;
  const toStore: StoredRecord = stored;
  return {
    content: retainText(r),
    options: {
      documentId: r.documentId,
      timestamp: r.learnedAt,
      context: `REWIND ${r.kind} memory (${r.provenance})`,
      metadata: { [FORMAT_KEY]: FORMAT_VERSION, [RECORD_KEY]: JSON.stringify(toStore) },
      tags: tagsFor(r),
      updateMode: "replace",
    },
  };
}

export interface GroupedRecall {
  records: MemoryRecord[];
  /** Results that could not be turned into a REWIND record (foreign facts, observations, bad metadata). */
  skipped: { id: string; reason: string }[];
}

/**
 * Hindsight returns ranked facts; several facts can come from one document. Group them back
 * into REWIND records in rank order, validate each with the contract schema, and take trust
 * state from REWIND's ledger, never from the recalled payload.
 */
export function fromRecallResults(
  results: RecallResult[],
  ledger: Map<string, TrustEntry>,
  limit: number,
): GroupedRecall {
  const byDoc = new Map<string, { record: MemoryRecord; score: number; invalidTag: boolean }>();
  const skipped: GroupedRecall["skipped"] = [];

  for (const r of results) {
    const docId = r.document_id;
    if (!docId) {
      skipped.push({ id: r.id, reason: `no document id (type ${r.type ?? "unknown"})` });
      continue;
    }
    const score = r.scores?.final ?? 0;
    const invalidTag = (r.tags ?? []).includes(INVALIDATED_TAG);
    const seen = byDoc.get(docId);
    if (seen) {
      seen.score = Math.max(seen.score, score);
      seen.invalidTag ||= invalidTag;
      continue;
    }
    const meta = r.metadata ?? {};
    if (meta[FORMAT_KEY] !== FORMAT_VERSION || !meta[RECORD_KEY]) {
      skipped.push({ id: r.id, reason: "not a REWIND record" });
      continue;
    }
    let raw: unknown;
    try {
      raw = JSON.parse(meta[RECORD_KEY]);
    } catch {
      skipped.push({ id: r.id, reason: "record metadata is not valid JSON" });
      continue;
    }
    const parsed = MemoryRecordSchema.safeParse(raw);
    if (!parsed.success) {
      skipped.push({ id: r.id, reason: `record fails schema: ${parsed.error.issues[0]?.message ?? "invalid"}` });
      continue;
    }
    if (parsed.data.documentId !== docId) {
      skipped.push({ id: r.id, reason: `record id ${parsed.data.documentId} does not match document ${docId}` });
      continue;
    }
    byDoc.set(docId, { record: parsed.data, score, invalidTag });
  }

  const records = [...byDoc.values()].slice(0, limit).map(({ record, score, invalidTag }, i) => {
    const trust = ledger.get(record.documentId);
    const invalidated = invalidTag || trust?.invalidated === true;
    const quarantined = trust?.quarantined === true;
    return {
      ...record,
      successes: trust?.successes ?? 0,
      failures: trust?.failures ?? 0,
      status: invalidated ? ("invalidated" as const) : quarantined ? ("quarantined" as const) : ("active" as const),
      recallRank: i + 1,
      semanticScore: score,
    };
  });
  return { records, skipped };
}

/** Document ids referenced by a recall, in rank order (for the ledger lookup). */
export function documentIds(results: RecallResult[]): string[] {
  return [...new Set(results.map((r) => r.document_id).filter((d): d is string => Boolean(d)))];
}
