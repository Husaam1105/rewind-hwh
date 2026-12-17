import { createHash } from "node:crypto";
import type { MemoryRecord } from "@rewind/contracts";

/** Stable JSON: object keys sorted at every level so the same data always hashes the same. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
}

/**
 * The fields covered by the integrity hash: everything that could change what the memory
 * tells an agent to do. Trust counters and status are excluded (they change legitimately).
 */
export function memoryHash(m: Pick<MemoryRecord, "documentId" | "kind" | "content" | "provenance" | "fingerprint" | "claimedCause" | "action" | "learnedAt" | "sourceUrl">): string {
  const covered = {
    documentId: m.documentId,
    kind: m.kind,
    content: m.content,
    provenance: m.provenance,
    sourceUrl: m.sourceUrl,
    fingerprint: m.fingerprint,
    claimedCause: m.claimedCause,
    action: m.action,
    learnedAt: m.learnedAt,
  };
  return createHash("sha256").update(canonicalJson(covered)).digest("hex");
}
