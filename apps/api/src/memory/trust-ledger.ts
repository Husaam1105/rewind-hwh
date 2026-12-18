/**
 * REWIND's own record of how far each memory can be trusted: outcome counters and invalidation.
 *
 * This never comes from Hindsight. Recalled metadata is data anyone with write access to the bank
 * could have shaped, so a memory claiming "22 successes" in its own payload proves nothing.
 * The in-memory ledger is used without Firestore and forgets everything on restart.
 */
export interface TrustEntry {
  successes: number;
  failures: number;
  invalidated: boolean;
  invalidationReason?: string;
  /** Set by an approver from the Memory Explorer; false once restored, undefined if never touched. */
  quarantined?: boolean;
}

export interface TrustLedger {
  get(documentIds: string[]): Promise<Map<string, TrustEntry>>;
  /**
   * Starting counters, called only by REWIND code that creates a memory (seeding, verified outcomes).
   * Does nothing once a memory has counters, so re-seeding never erases earned history.
   */
  init(documentId: string, counters: { successes: number; failures: number }): Promise<void>;
  recordOutcome(documentId: string, outcome: "success" | "failure"): Promise<void>;
  invalidate(documentId: string, reason: string): Promise<void>;
  setQuarantined(documentId: string, quarantined: boolean): Promise<void>;
}

export const TRUST_LEDGER = Symbol("TRUST_LEDGER");

/** Stored form: counters stay undefined until set, so quarantining first does not block `init`. */
export type StoredTrust = Partial<TrustEntry>;

export function toTrustEntry(d: StoredTrust | undefined): TrustEntry {
  return {
    successes: d?.successes ?? 0,
    failures: d?.failures ?? 0,
    invalidated: d?.invalidated ?? false,
    invalidationReason: d?.invalidationReason,
    quarantined: d?.quarantined,
  };
}

export class InMemoryTrustLedger implements TrustLedger {
  private readonly entries = new Map<string, StoredTrust>();

  async get(documentIds: string[]): Promise<Map<string, TrustEntry>> {
    return new Map(documentIds.map((id) => [id, toTrustEntry(this.entries.get(id))]));
  }

  async init(documentId: string, counters: { successes: number; failures: number }): Promise<void> {
    const existing = this.entries.get(documentId);
    if (existing?.successes !== undefined || existing?.failures !== undefined) return;
    this.entries.set(documentId, { ...existing, ...counters });
  }

  async recordOutcome(documentId: string, outcome: "success" | "failure"): Promise<void> {
    const e = this.entries.get(documentId);
    this.entries.set(documentId, {
      ...e,
      successes: (e?.successes ?? 0) + (outcome === "success" ? 1 : 0),
      failures: (e?.failures ?? 0) + (outcome === "failure" ? 1 : 0),
    });
  }

  async invalidate(documentId: string, reason: string): Promise<void> {
    this.entries.set(documentId, { ...this.entries.get(documentId), invalidated: true, invalidationReason: reason });
  }

  async setQuarantined(documentId: string, quarantined: boolean): Promise<void> {
    this.entries.set(documentId, { ...this.entries.get(documentId), quarantined });
  }
}
