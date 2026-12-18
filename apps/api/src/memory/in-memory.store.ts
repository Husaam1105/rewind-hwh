import type { MemoryRecord } from "@rewind/contracts";
import { tagsFor } from "./hindsight.mapping";
import type { MemoryPort } from "./memory.port";
import type { TrustEntry, TrustLedger } from "./trust-ledger";

export function applyTrust(r: MemoryRecord, t: TrustEntry | undefined): MemoryRecord {
  return {
    ...r,
    successes: t?.successes ?? 0,
    failures: t?.failures ?? 0,
    status: t?.invalidated ? "invalidated" : t?.quarantined ? "quarantined" : "active",
  };
}

/**
 * Keyword-overlap stand-in for Hindsight recall: deterministic, no network. Ranking is crude
 * (shared words between query and memory text, service and symptoms), so use Hindsight for demos.
 */
export class InMemoryMemoryStore implements MemoryPort {
  readonly backend = "in-memory";
  private readonly docs = new Map<string, MemoryRecord>();

  constructor(private readonly ledger: TrustLedger) {}

  async retain(record: MemoryRecord): Promise<void> {
    const { successes, failures, status: _s, recallRank: _r, semanticScore: _sc, ...stored } = record;
    this.docs.set(record.documentId, stored as MemoryRecord);
    await this.ledger.init(record.documentId, { successes: successes ?? 0, failures: failures ?? 0 });
  }

  async recall(query: string, opts: { tags?: string[]; limit?: number } = {}): Promise<MemoryRecord[]> {
    const words = new Set(query.toLowerCase().split(/[^a-z0-9_.-]+/).filter((w) => w.length > 2));
    const scored = [...this.docs.values()]
      .filter((d) => (opts.tags ?? []).every((t) => tagsFor(d).includes(t)))
      .map((d) => {
        const text = `${d.content} ${d.fingerprint.service} ${(d.fingerprint.symptoms ?? []).join(" ")} ${d.claimedCause?.component ?? ""} ${d.claimedCause?.condition ?? ""}`.toLowerCase();
        const hits = [...words].filter((w) => text.includes(w)).length;
        return { d, hits, score: words.size ? hits / words.size : 0 };
      })
      .filter((x) => x.hits > 0)
      .sort((a, b) => b.hits - a.hits || b.d.learnedAt.localeCompare(a.d.learnedAt))
      .slice(0, opts.limit ?? 10);
    const trust = await this.ledger.get(scored.map((x) => x.d.documentId));
    return scored.map((x, i) => ({ ...applyTrust(x.d, trust.get(x.d.documentId)), recallRank: i + 1, semanticScore: x.score }));
  }

  async reflect(question: string): Promise<string> {
    const docs = [...this.docs.values()];
    const byService = new Map<string, number>();
    for (const d of docs) byService.set(d.fingerprint.service, (byService.get(d.fingerprint.service) ?? 0) + 1);
    const top = [...byService.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4);
    return `Offline summary (no Hindsight connected) for "${question}": ${docs.length} memories. Most frequent services: ${top
      .map(([s, n]) => `${s} (${n})`)
      .join(", ")}. Connect Hindsight for consolidated observations.`;
  }

  async invalidate(documentId: string, reason: string): Promise<void> {
    await this.ledger.invalidate(documentId, reason);
  }

  async setQuarantined(documentId: string, quarantined: boolean): Promise<void> {
    await this.ledger.setQuarantined(documentId, quarantined);
  }

  async list(): Promise<MemoryRecord[]> {
    const docs = [...this.docs.values()];
    const trust = await this.ledger.get(docs.map((d) => d.documentId));
    return docs.map((d) => applyTrust(d, trust.get(d.documentId)));
  }

  async get(documentId: string): Promise<MemoryRecord | undefined> {
    const d = this.docs.get(documentId);
    if (!d) return undefined;
    const trust = await this.ledger.get([documentId]);
    return applyTrust(d, trust.get(documentId));
  }
}
