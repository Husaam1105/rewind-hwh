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
export const QUARANTINED_TAG = "status:quarantined";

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

/** The REWIND record inside a document's or fact's metadata, or why there is none. */
export function recordFromMetadata(docId: string, meta: Record<string, unknown> | null | undefined): { record: MemoryRecord } | { reason: string } {
  const json = meta?.[RECORD_KEY];
  if (meta?.[FORMAT_KEY] !== FORMAT_VERSION || typeof json !== "string" || !json) return { reason: "not a REWIND record" };
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return { reason: "record metadata is not valid JSON" };
  }
  const parsed = MemoryRecordSchema.safeParse(raw);
  if (!parsed.success) return { reason: `record fails schema: ${parsed.error.issues[0]?.message ?? "invalid"}` };
  if (parsed.data.documentId !== docId) return { reason: `record id ${parsed.data.documentId} does not match document ${docId}` };
  return { record: parsed.data };
}

/**
 * Trust state comes from REWIND's ledger. Status tags on the document can only lower trust: they keep
 * a memory blocked after a restart that lost the in-memory ledger. An explicit restore in the ledger
 * wins over a leftover quarantine tag.
 */
export function withTrust(record: MemoryRecord, trust: TrustEntry | undefined, tags: string[]): MemoryRecord {
  const invalidated = trust?.invalidated === true || tags.includes(INVALIDATED_TAG);
  const quarantined = trust?.quarantined ?? tags.includes(QUARANTINED_TAG);
  return {
    ...record,
    successes: trust?.successes ?? 0,
    failures: trust?.failures ?? 0,
    status: invalidated ? "invalidated" : quarantined ? "quarantined" : "active",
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
  const byDoc = new Map<string, { record: MemoryRecord; score: number; tags: Set<string> }>();
  const skipped: GroupedRecall["skipped"] = [];

  for (const r of results) {
    const docId = r.document_id;
    if (!docId) {
      skipped.push({ id: r.id, reason: `no document id (type ${r.type ?? "unknown"})` });
      continue;
    }
    const score = r.scores?.final ?? 0;
    const seen = byDoc.get(docId);
    if (seen) {
      seen.score = Math.max(seen.score, score);
      for (const t of r.tags ?? []) seen.tags.add(t);
      continue;
    }
    const found = recordFromMetadata(docId, r.metadata);
    if ("reason" in found) skipped.push({ id: r.id, reason: found.reason });
    else byDoc.set(docId, { record: found.record, score, tags: new Set(r.tags ?? []) });
  }

  const records = [...byDoc.values()].slice(0, limit).map(({ record, score, tags }, i) => ({
    ...withTrust(record, ledger.get(record.documentId), [...tags]),
    recallRank: i + 1,
    semanticScore: score,
  }));
  return { records, skipped };
}

/** Document ids referenced by a recall, in rank order (for the ledger lookup). */
export function documentIds(results: RecallResult[]): string[] {
  return [...new Set(results.map((r) => r.document_id).filter((d): d is string => Boolean(d)))];
}
