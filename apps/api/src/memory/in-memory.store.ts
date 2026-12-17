import type { MemoryRecord } from "@rewind/contracts";
import type { MemoryPort } from "./memory.port";

/** Keyword-overlap fake of Hindsight recall. Good enough for tests and UI work; not for demos. */
export class InMemoryMemoryStore implements MemoryPort {
  private readonly docs = new Map<string, MemoryRecord>();

  async retain(record: MemoryRecord): Promise<void> {
    this.docs.set(record.documentId, record);
  }

  async recall(query: string, opts: { tags?: string[]; limit?: number } = {}): Promise<MemoryRecord[]> {
    const words = new Set(query.toLowerCase().split(/\W+/).filter((w) => w.length > 2));
    const scored = [...this.docs.values()]
      .filter((d) => d.status !== "invalidated")
      .map((d) => {
        const text = `${d.content} ${d.fingerprint.service} ${(d.fingerprint.symptoms ?? []).join(" ")}`.toLowerCase();
        const hits = [...words].filter((w) => text.includes(w)).length;
        return { d, hits };
      })
      .filter((x) => x.hits > 0)
      .sort((a, b) => b.hits - a.hits)
      .slice(0, opts.limit ?? 10);
    return scored.map((x, i) => ({ ...x.d, recallRank: i + 1 }));
  }

  async reflect(question: string): Promise<string> {
    return `(fake reflect) ${this.docs.size} memories available for: ${question}`;
  }

  async invalidate(documentId: string): Promise<void> {
    const d = this.docs.get(documentId);
    if (d) this.docs.set(documentId, { ...d, status: "invalidated" });
  }
}
