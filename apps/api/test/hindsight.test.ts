import { beforeEach, describe, expect, it } from "vitest";
import { assessMemory } from "@rewind/reliability";
import { deploymentRegression, Simulation } from "@rewind/simulator";
import type { RecallResult } from "@vectorize-io/hindsight-client";
import { FORMAT_KEY, INVALIDATED_TAG, RECORD_KEY, toRetainPayload } from "../src/memory/hindsight.mapping";
import { HindsightMemoryStore, type HindsightApi } from "../src/memory/hindsight.store";
import { InMemoryTrustLedger } from "../src/memory/trust-ledger";
import { toMemoryRecord } from "../src/simulator/seed";

const KEY = "test-integrity-key-0123456789";
const BANK = "rewind-test";

/**
 * Fake Hindsight: stores retained documents and answers recall by splitting each document into
 * two "facts" (as extraction would), carrying the document's id, metadata and tags. Keyword match.
 */
class FakeHindsight {
  docs = new Map<string, { content: string; metadata: Record<string, string>; tags: string[] }>();
  calls: { method: string; args: unknown[] }[] = [];
  extra: RecallResult[] = [];
  listWithMetadata = true;

  api(): HindsightApi {
    const self = this;
    return {
      async createBank(...args: unknown[]) {
        self.calls.push({ method: "createBank", args });
        return {} as never;
      },
      async retain(_bank: string, content: unknown, options?: { documentId?: string; metadata?: Record<string, string>; tags?: string[] }) {
        self.calls.push({ method: "retain", args: [content, options] });
        self.docs.set(options!.documentId!, { content: content as string, metadata: options!.metadata!, tags: options!.tags! });
        return {} as never;
      },
      async recall(_bank: string, query: string, options?: { tags?: string[] }) {
        self.calls.push({ method: "recall", args: [query, options] });
        const words = query.toLowerCase().split(/\W+/).filter((w) => w.length > 3);
        const results: RecallResult[] = [];
        let rank = 0;
        for (const [id, d] of self.docs) {
          if (!(options?.tags ?? []).every((t) => d.tags.includes(t))) continue;
          const hits = words.filter((w) => d.content.toLowerCase().includes(w)).length;
          if (!hits) continue;
          for (const part of d.content.split("\n")) {
            results.push({ id: `${id}#${rank++}`, text: part, type: "world", document_id: id, metadata: d.metadata, tags: d.tags, scores: { final: hits / words.length } } as RecallResult);
          }
        }
        results.sort((a, b) => (b.scores?.final ?? 0) - (a.scores?.final ?? 0));
        return { results: [...results, ...self.extra] } as never;
      },
      async reflect(_bank: string, query: string) {
        self.calls.push({ method: "reflect", args: [query] });
        return { text: `summary of ${self.docs.size} incidents` } as never;
      },
      // Real lists may or may not carry the metadata, so the fake can do both.
      async listDocuments(_bank: string, options?: { cursor?: string }) {
        const all = [...self.docs].map(([id, d]) => ({ id, tags: d.tags, document_metadata: self.listWithMetadata ? d.metadata : null }));
        const from = Number(options?.cursor ?? 0);
        return { items: all.slice(from, from + 2), total: all.length, limit: 2, offset: from, next_cursor: from + 2 < all.length ? String(from + 2) : null } as never;
      },
      async getDocument(_bank: string, id: string) {
        const d = self.docs.get(id);
        return (d ? { id, tags: d.tags, document_metadata: d.metadata } : null) as never;
      },
      async updateDocument(_bank: string, id: string, options: { addTags?: string[]; removeTags?: string[] }) {
        self.calls.push({ method: "updateDocument", args: [id, options] });
        const d = self.docs.get(id);
        if (d) d.tags = [...d.tags.filter((t) => !options.removeTags?.includes(t)), ...(options.addTags ?? [])];
        return {} as never;
      },
    } as unknown as HindsightApi;
  }
}

const seeds = deploymentRegression.seedMemories.map((m) => toMemoryRecord(m, KEY));
const rollback = seeds.find((s) => s.documentId === "inc-1203-action-1")!;

let fake: FakeHindsight;
let ledger: InMemoryTrustLedger;
let store: HindsightMemoryStore;

beforeEach(() => {
  fake = new FakeHindsight();
  ledger = new InMemoryTrustLedger();
  store = new HindsightMemoryStore(fake.api(), ledger, { bankId: BANK });
});

describe("retain payload", () => {
  it("stores one document per memory with record metadata, tags and timestamp, but no trust state", () => {
    const p = toRetainPayload(rollback);
    expect(p.options.documentId).toBe("inc-1203-action-1");
    expect(p.options.timestamp).toBe(rollback.learnedAt);
    expect(p.options.tags).toEqual(expect.arrayContaining(["rewind", "kind:resolution", "service:checkout-service", "arch:arch-rev-4"]));
    const stored = JSON.parse(p.options.metadata[RECORD_KEY]!);
    expect(stored.storedHash).toBe(rollback.storedHash);
    expect(stored).not.toHaveProperty("successes");
    expect(stored).not.toHaveProperty("status");
    expect(p.content).toContain("Symptoms: checkout_5xx_spike");
  });
});

describe("HindsightMemoryStore", () => {
  it("creates the bank once, then round-trips records that still pass the integrity gate", async () => {
    for (const s of seeds) await store.retain(s);
    const recalled = await store.recall("checkout 5xx spike after deploy");
    expect(fake.calls.filter((c) => c.method === "createBank")).toHaveLength(1);
    expect(new Set(recalled.map((r) => r.documentId)).size).toBe(recalled.length); // grouped by document
    const back = recalled.find((r) => r.documentId === rollback.documentId)!;
    expect(back.recallRank).toBeGreaterThan(0);

    const sim = new Simulation(deploymentRegression, 42);
    sim.advance(5);
    const snap = sim.snapshot();
    const a = assessMemory(back, snap, { now: new Date(snap.takenAt), integrityKey: KEY });
    expect(a.verdict).toBe("trusted");
  });

  it("filters recall to REWIND documents and passes extra tags", async () => {
    await store.retain(rollback);
    await store.recall("checkout", { tags: ["service:checkout-service"] });
    const opts = fake.calls.find((c) => c.method === "recall")!.args[1] as { tags: string[]; tagsMatch: string; types: string[] };
    expect(opts.tags).toEqual(["rewind", "service:checkout-service"]);
    expect(opts.tagsMatch).toBe("all_strict");
    expect(opts.types).toEqual(["world", "experience"]);
  });

  it("takes counters from the ledger, not from what Hindsight returns", async () => {
    await store.retain(rollback);
    // Someone with bank access rewrites the metadata to claim a long success record.
    const doc = fake.docs.get(rollback.documentId)!;
    const tampered = { ...JSON.parse(doc.metadata[RECORD_KEY]!), successes: 99 };
    doc.metadata = { ...doc.metadata, [RECORD_KEY]: JSON.stringify(tampered) };
    const [r] = await store.recall("checkout deploy");
    expect(r?.successes).toBe(3); // what REWIND recorded at retain, not the 99 in the payload
  });

  it("uses ledger counters for valid records", async () => {
    await store.retain(rollback);
    await ledger.recordOutcome(rollback.documentId, "failure");
    const [r] = await store.recall("checkout deploy");
    expect(r?.successes).toBe(3);
    expect(r?.failures).toBe(1);
  });

  it("skips foreign facts, observations and malformed records instead of failing", async () => {
    await store.retain(rollback);
    const skipped: string[] = [];
    store = new HindsightMemoryStore(fake.api(), ledger, { bankId: BANK, onSkipped: (s) => skipped.push(...s.map((x) => x.reason)) });
    fake.extra = [
      { id: "obs-1", text: "Checkout often fails after deploys", type: "observation" } as RecallResult,
      { id: "f-2", text: "x", document_id: "other", metadata: { [FORMAT_KEY]: "1", [RECORD_KEY]: "{not json" } } as RecallResult,
      { id: "f-3", text: "x", document_id: "spoof", metadata: { [FORMAT_KEY]: "1", [RECORD_KEY]: JSON.stringify({ ...rollback, successes: undefined, failures: undefined, status: undefined }) } } as RecallResult,
    ];
    const recalled = await store.recall("checkout deploy");
    expect(recalled.map((r) => r.documentId)).toEqual([rollback.documentId]);
    expect(skipped.join(" | ")).toMatch(/no document id/);
    expect(skipped.join(" | ")).toMatch(/not valid JSON/);
    expect(skipped.join(" | ")).toMatch(/does not match document spoof/);
  });

  it("invalidate marks the record invalidated (ledger) and tags the document", async () => {
    await store.retain(rollback);
    await store.invalidate(rollback.documentId, "rollback target 4.7 was retired");
    const [r] = await store.recall("checkout deploy");
    expect(r?.status).toBe("invalidated");
    expect(fake.docs.get(rollback.documentId)!.tags).toContain(INVALIDATED_TAG);
  });

  it("still invalidates when the Hindsight tag update fails", async () => {
    await store.retain(rollback);
    const api = fake.api();
    api.updateDocument = async () => {
      throw new Error("503");
    };
    const s2 = new HindsightMemoryStore(api, ledger, { bankId: BANK });
    await s2.invalidate(rollback.documentId, "test");
    const [r] = await s2.recall("checkout deploy");
    expect(r?.status).toBe("invalidated");
  });

  it.each([true, false])("lists every memory after a restart (list carries metadata: %s)", async (withMetadata) => {
    fake.listWithMetadata = withMetadata;
    for (const s of seeds) await store.retain(s);
    const restarted = new HindsightMemoryStore(fake.api(), ledger, { bankId: BANK });
    expect((await restarted.list()).map((r) => r.documentId).sort()).toEqual(seeds.map((s) => s.documentId).sort());
    expect((await restarted.get(rollback.documentId))?.storedHash).toBe(rollback.storedHash);
    expect(await restarted.get("no-such-memory")).toBeUndefined();
  });

  it("a quarantine survives a restart that lost the ledger, and restore lifts it", async () => {
    await store.retain(rollback);
    await store.setQuarantined(rollback.documentId, true);
    const restarted = new HindsightMemoryStore(fake.api(), new InMemoryTrustLedger(), { bankId: BANK });
    expect((await restarted.recall("checkout deploy"))[0]?.status).toBe("quarantined");
    expect((await restarted.get(rollback.documentId))?.status).toBe("quarantined");
    await restarted.setQuarantined(rollback.documentId, false);
    expect((await restarted.recall("checkout deploy"))[0]?.status).toBe("active");
  });

  it("reflect returns Hindsight's text", async () => {
    await expect(store.reflect("what keeps breaking checkout?")).resolves.toMatch(/summary/);
  });
});

