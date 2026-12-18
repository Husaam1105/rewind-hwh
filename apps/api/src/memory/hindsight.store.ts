import type { MemoryRecord } from "@rewind/contracts";
import type { HindsightClient } from "@vectorize-io/hindsight-client";
import { documentIds, fromRecallResults, INVALIDATED_TAG, QUARANTINED_TAG, recordFromMetadata, REWIND_TAG, toRetainPayload, withTrust } from "./hindsight.mapping";
import type { MemoryPort } from "./memory.port";
import type { TrustLedger } from "./trust-ledger";

/** The slice of the Hindsight client REWIND uses; tests pass a fake with the same shape. */
export type HindsightApi = Pick<HindsightClient, "createBank" | "retain" | "recall" | "reflect" | "updateDocument" | "listDocuments" | "getDocument">;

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

/** 100 documents a page: far more than a demo bank holds, and a stop if a cursor ever loops. */
const MAX_LIST_PAGES = 50;

export class HindsightMemoryStore implements MemoryPort {
  readonly backend = "hindsight";
  private bankReady: Promise<void> | null = null;
  /** Records seen by this process. Only a cache: after a restart it is filled again from Hindsight. */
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
   * is best-effort and keeps the memory blocked if the ledger is lost; the facts stay, for the audit trail.
   */
  async invalidate(documentId: string, reason: string): Promise<void> {
    await this.ledger.invalidate(documentId, reason);
    await this.tag(documentId, { addTags: [INVALIDATED_TAG] });
  }

  async setQuarantined(documentId: string, quarantined: boolean): Promise<void> {
    await this.ledger.setQuarantined(documentId, quarantined);
    await this.tag(documentId, quarantined ? { addTags: [QUARANTINED_TAG] } : { removeTags: [QUARANTINED_TAG] });
  }

  private async tag(documentId: string, change: { addTags?: string[]; removeTags?: string[] }): Promise<void> {
    try {
      await this.client.updateDocument(this.opts.bankId, documentId, change);
    } catch (err) {
      console.warn(`Hindsight status tag for ${documentId} not changed: ${(err as Error).message}`);
    }
  }

  /** Every REWIND document in the bank, so the Memory Explorer is complete after a restart. */
  async list(): Promise<MemoryRecord[]> {
    await this.ensureBank();
    const tags = new Map<string, string[]>();
    const found = new Map<string, MemoryRecord>();
    let cursor: string | undefined;
    for (let page = 0; page < MAX_LIST_PAGES; page++) {
      const res = await this.client.listDocuments(this.opts.bankId, { tags: [REWIND_TAG], tagsMatch: "all_strict", limit: 100, ...(cursor ? { cursor } : {}) });
      await Promise.all(
        res.items.map(async (item) => {
          tags.set(item.id, item.tags ?? []);
          const inList = recordFromMetadata(item.id, item.document_metadata);
          const record = "record" in inList ? inList.record : (this.catalog.get(item.id) ?? (await this.fetch(item.id))?.record);
          if (record) found.set(item.id, record);
        }),
      );
      cursor = res.next_cursor ?? undefined;
      if (!cursor) break;
    }
    // Just-retained documents may not be listed yet.
    for (const [id, r] of this.catalog) if (!found.has(id)) found.set(id, r);
    for (const [id, r] of found) this.catalog.set(id, r);
    const trust = await this.ledger.get([...found.keys()]);
    return [...found].map(([id, r]) => withTrust(r, trust.get(id), tags.get(id) ?? []));
  }

  async get(documentId: string): Promise<MemoryRecord | undefined> {
    await this.ensureBank();
    const doc = await this.fetch(documentId);
    const record = doc?.record ?? this.catalog.get(documentId);
    if (!record) return undefined;
    return withTrust(record, (await this.ledger.get([documentId])).get(documentId), doc?.tags ?? []);
  }

  private async fetch(documentId: string): Promise<{ record: MemoryRecord; tags: string[] } | undefined> {
    const doc = await this.client.getDocument(this.opts.bankId, documentId);
    if (!doc) return undefined;
    const parsed = recordFromMetadata(documentId, doc.document_metadata);
    return "record" in parsed ? { record: parsed.record, tags: doc.tags ?? [] } : undefined;
  }
}
