/**
 * REWIND's own record of how far each memory can be trusted: outcome counters and invalidation.
 *
 * This never comes from Hindsight. Recalled metadata is data anyone with write access to the bank
 * could have shaped, so a memory claiming "22 successes" in its own payload proves nothing.
 * The in-memory ledger is for development; Developer 1 replaces it with a Firestore collection
 * keyed by documentId (same interface).
 */
export interface TrustEntry {
  successes: number;
  failures: number;
  invalidated: boolean;
  invalidationReason?: string;
  /** Set by an approver from the Memory Explorer; lifted by restore. */
  quarantined?: boolean;
}

export interface TrustLedger {
  get(documentIds: string[]): Promise<Map<string, TrustEntry>>;
  /** Called only by REWIND code paths that create a memory (seeding, verified outcomes). */
  init(documentId: string, counters: { successes: number; failures: number }): Promise<void>;
  recordOutcome(documentId: string, outcome: "success" | "failure"): Promise<void>;
  invalidate(documentId: string, reason: string): Promise<void>;
  setQuarantined(documentId: string, quarantined: boolean): Promise<void>;
}

export const TRUST_LEDGER = Symbol("TRUST_LEDGER");

const EMPTY: TrustEntry = { successes: 0, failures: 0, invalidated: false };

export class InMemoryTrustLedger implements TrustLedger {
  private readonly entries = new Map<string, TrustEntry>();

  async get(documentIds: string[]): Promise<Map<string, TrustEntry>> {
    return new Map(documentIds.map((id) => [id, this.entries.get(id) ?? EMPTY]));
  }

  async init(documentId: string, counters: { successes: number; failures: number }): Promise<void> {
    const existing = this.entries.get(documentId);
    this.entries.set(documentId, { ...(existing ?? EMPTY), ...counters });
  }

  async recordOutcome(documentId: string, outcome: "success" | "failure"): Promise<void> {
    const e = this.entries.get(documentId) ?? EMPTY;
    this.entries.set(documentId, {
      ...e,
      successes: e.successes + (outcome === "success" ? 1 : 0),
      failures: e.failures + (outcome === "failure" ? 1 : 0),
    });
  }

  async invalidate(documentId: string, reason: string): Promise<void> {
    const e = this.entries.get(documentId) ?? EMPTY;
    this.entries.set(documentId, { ...e, invalidated: true, invalidationReason: reason });
  }

  async setQuarantined(documentId: string, quarantined: boolean): Promise<void> {
    const e = this.entries.get(documentId) ?? EMPTY;
    this.entries.set(documentId, { ...e, quarantined });
  }
}
