import type { MemoryRecord } from "@rewind/contracts";

/**
 * The only way the rest of REWIND touches long-term memory. Two implementations:
 * - InMemoryMemoryStore: a fake for tests and for building the UI before keys exist.
 * - HindsightMemoryStore (hour 0, Developer 2): wraps @vectorize-io/hindsight-client.
 *
 * Rules from the blueprint: every outcome is a new document (re-retaining an id replaces
 * its facts); only verified outcomes are retained as fact; writes go through the outbox.
 */
export interface MemoryPort {
  retain(record: MemoryRecord): Promise<void>;
  /** Several focused queries per incident; results merged by documentId by the caller. */
  recall(query: string, opts?: { tags?: string[]; limit?: number }): Promise<MemoryRecord[]>;
  /** Pattern summaries for the Memory Explorer only, never to choose an action. */
  reflect(question: string): Promise<string>;
  invalidate(documentId: string, reason: string): Promise<void>;
}

export const MEMORY_PORT = Symbol("MEMORY_PORT");
