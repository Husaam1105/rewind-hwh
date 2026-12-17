import type { MemoryRecord } from "@rewind/contracts";

/**
 * The only way the rest of REWIND touches long-term memory. Two implementations:
 * - InMemoryMemoryStore: keyword-matching fake for tests, offline demos and fast experiment runs.
 * - HindsightMemoryStore: Hindsight Cloud via @vectorize-io/hindsight-client.
 *
 * Both take trust state (success/failure counts, invalidation, quarantine) from the TrustLedger,
 * never from stored memory content. Every outcome is a new document; re-retaining an id replaces it.
 */
export interface MemoryPort {
  readonly backend: string;
  retain(record: MemoryRecord): Promise<void>;
  /** One focused query; callers run several per incident and merge by documentId. */
  recall(query: string, opts?: { tags?: string[]; limit?: number }): Promise<MemoryRecord[]>;
  /** Pattern summaries for the Memory Explorer only, never to choose an action. */
  reflect(question: string): Promise<string>;
  invalidate(documentId: string, reason: string): Promise<void>;
  /** Memories this REWIND instance retained, with current trust state (Memory Explorer). */
  list(): Promise<MemoryRecord[]>;
  get(documentId: string): Promise<MemoryRecord | undefined>;
}

export const MEMORY_PORT = Symbol("MEMORY_PORT");
