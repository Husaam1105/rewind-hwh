import { createHmac } from "node:crypto";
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
 * Keyed integrity tag (HMAC-SHA256) over everything that could change what the memory tells
 * an agent to do. Keyed, because the tag is stored next to the data: with a plain hash, anyone
 * able to write a memory could recompute it. The key lives only in the API's environment
 * (REWIND_INTEGRITY_KEY) and is never sent to Hindsight, the LLM or the browser.
 *
 * Trust counters and status are not covered (they change legitimately); REWIND must read them
 * from its own store (Firestore, keyed by documentId), never from the memory text it recalls.
 */
export function memoryHash(
  m: Pick<MemoryRecord, "documentId" | "kind" | "content" | "provenance" | "fingerprint" | "claimedCause" | "action" | "learnedAt" | "sourceUrl" | "corrects">,
  key: string,
): string {
  if (key.length < 16) throw new Error("integrity key must be at least 16 characters");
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
    corrects: m.corrects,
  };
  return createHmac("sha256", key).update(canonicalJson(covered)).digest("hex");
}
