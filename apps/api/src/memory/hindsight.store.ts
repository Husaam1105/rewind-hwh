import type { MemoryRecord } from "@rewind/contracts";
import type { HindsightClient } from "@vectorize-io/hindsight-client";
import { documentIds, fromRecallResults, INVALIDATED_TAG, REWIND_TAG, toRetainPayload } from "./hindsight.mapping";
import { applyTrust } from "./in-memory.store";
import type { MemoryPort } from "./memory.port";
import type { TrustLedger } from "./trust-ledger";

/** The slice of the Hindsight client REWIND uses; tests pass a fake with the same shape. */
export type HindsightApi = Pick<HindsightClient, "createBank" | "retain" | "recall" | "reflect" | "updateDocument">;

export interface HindsightStoreOptions {
  bankId: string;
  /** Recall token budget; facts per query are limited by tokens, not count. */
  recallMaxTokens?: number;
  /** Called with recall results that were not REWIND records (useful in the hour-0 check and logs). */
  onSkipped?: (skipped: { id: string; reason: string }[]) => void;
}

const REFLECT_MISSION =
  "You are the long-term memory of an incident-response team. Summarise patterns across incidents: " +
  "recurring causes, fixes that worked or failed, and how the architecture changed. Say when evidence is thin. " +
  "Never recommend an action to execute: actions are chosen elsewhere, after reliability checks.";

const RETAIN_MISSION =
  "Extract incident facts: affected service and version, architecture revision, symptoms, root cause, " +
  "action taken and whether it worked. Keep service names, versions and parameters exactly as written.";

export class HindsightMemoryStore implements MemoryPort {
  readonly backend = "hindsight";
  private bankReady: Promise<void> | null = null;
  /** What this process retained, for the Memory Explorer (Hindsight's list API does not return our metadata). */
  private readonly catalog = new Map<string, MemoryRecord>();

  constructor(
    private readonly client: HindsightApi,
    private readonly ledger: TrustLedger,
    private readonly opts: HindsightStoreOptions,
  ) {}

  /** Create or update the bank once per process (createBank is an upsert). */
  ensureBank(): Promise<void> {
    this.bankReady ??= this.client
      .createBank(this.opts.bankId, { reflectMission: REFLECT_MISSION, retainMission: RETAIN_MISSION })
      .then(() => undefined)
      .catch((err: unknown) => {
        this.bankReady = null; // allow a retry on the next call
        throw err;
      });
    return this.bankReady;
  }

  /**
   * Store one memory as one Hindsight document. Call only from REWIND code that created the record
   * (seeding, verified outcomes): the counters it carries are copied into the trust ledger here.
   * Every outcome should be a new documentId; re-retaining an id replaces that document's facts.
   */
  async retain(record: MemoryRecord): Promise<void> {
    await this.ensureBank();
    const { content, options } = toRetainPayload(record);
    await this.client.retain(this.opts.bankId, content, options);
    this.catalog.set(record.documentId, record);
    await this.ledger.init(record.documentId, { successes: record.successes ?? 0, failures: record.failures ?? 0 });
  }

  async recall(query: string, opts: { tags?: string[]; limit?: number } = {}): Promise<MemoryRecord[]> {
    await this.ensureBank();
    const res = await this.client.recall(this.opts.bankId, query, {
      // Raw facts carry document ids and metadata; observations are consolidated across documents
      // and belong in the Memory Explorer (reflect), not in action selection.
      types: ["world", "experience"],
      budget: "mid",
      maxTokens: this.opts.recallMaxTokens ?? 4096,
      tags: [REWIND_TAG, ...(opts.tags ?? [])],
      tagsMatch: "all_strict",
    });
    const ledger = await this.ledger.get(documentIds(res.results));
    const { records, skipped } = fromRecallResults(res.results, ledger, opts.limit ?? 10);
    if (skipped.length) this.opts.onSkipped?.(skipped);
    return records;
  }

  async reflect(question: string): Promise<string> {
    await this.ensureBank();
    const res = await this.client.reflect(this.opts.bankId, question, {
      budget: "mid",
      tags: [REWIND_TAG],
      tagsMatch: "all_strict",
    });
    return res.text;
  }

  /**
   * The ledger is the source of truth (the status gate reads it through recall). The Hindsight tag
   * is best-effort so the Memory Explorer can show it; the facts stay, for the audit trail.
   */
  async invalidate(documentId: string, reason: string): Promise<void> {
    await this.ledger.invalidate(documentId, reason);
    try {
      await this.client.updateDocument(this.opts.bankId, documentId, { addTags: [INVALIDATED_TAG] });
    } catch (err) {
      console.warn(`Hindsight tag for invalidated ${documentId} not set: ${(err as Error).message}`);
    }
  }

  async list(): Promise<MemoryRecord[]> {
    const docs = [...this.catalog.values()];
    const trust = await this.ledger.get(docs.map((d) => d.documentId));
    return docs.map((d) => applyTrust(d, trust.get(d.documentId)));
  }

  async get(documentId: string): Promise<MemoryRecord | undefined> {
    const d = this.catalog.get(documentId);
    if (!d) return undefined;
    return applyTrust(d, (await this.ledger.get([documentId])).get(documentId));
  }
}
