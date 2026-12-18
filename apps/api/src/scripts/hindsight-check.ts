/**
 * Hour-0 Hindsight check. Run once keys exist:  pnpm --filter @rewind/api check:hindsight
 *
 * Uses a throwaway bank (rewind-hour0-<time>) and deletes it at the end (KEEP_BANK=1 keeps it).
 * Answers the questions the client's types cannot: do recalled facts carry our document id,
 * metadata and tags; do tag filters work; does re-retaining a document replace it; does a tag
 * added later reach recall; does reflect work. Paste the output into docs/decisions/.
 */
import "../config/env";
import { HindsightClient, type RecallResult } from "@vectorize-io/hindsight-client";
import { assessMemory } from "@rewind/reliability";
import { deploymentRegression, Simulation } from "@rewind/simulator";
import { integrityKey } from "../config/integrity-key";
import { INVALIDATED_TAG, RECORD_KEY } from "../memory/hindsight.mapping";
import { HindsightMemoryStore } from "../memory/hindsight.store";
import { InMemoryTrustLedger } from "../memory/trust-ledger";
import { toMemoryRecord } from "../simulator/seed";

type Outcome = "PASS" | "FAIL" | "INFO";
const results: { check: string; outcome: Outcome; detail: string }[] = [];
function report(check: string, outcome: Outcome, detail: string): void {
  results.push({ check, outcome, detail });
  console.log(`${outcome.padEnd(4)}  ${check}: ${detail}`);
}

async function timed<T>(fn: () => Promise<T>): Promise<[T, number]> {
  const t = Date.now();
  const v = await fn();
  return [v, Date.now() - t];
}

async function main(): Promise<void> {
  const baseUrl = process.env.HINDSIGHT_BASE_URL;
  const apiKey = process.env.HINDSIGHT_API_KEY;
  if (!baseUrl || !apiKey || apiKey === "replace-me") {
    console.error("Set HINDSIGHT_BASE_URL and HINDSIGHT_API_KEY in .env first.");
    process.exit(2);
  }
  const bankId = `rewind-hour0-${Date.now()}`;
  const client = new HindsightClient({ baseUrl, apiKey, userAgent: "rewind-hour0-check/0.1" });
  const ledger = new InMemoryTrustLedger();
  const store = new HindsightMemoryStore(client, ledger, {
    bankId,
    onSkipped: (s) => report("recall skipped results", "INFO", s.map((x) => x.reason).join("; ")),
  });
  const key = integrityKey();
  const seeds = deploymentRegression.seedMemories.map((m) => toMemoryRecord(m, key));
  const rollback = seeds.find((s) => s.documentId === "inc-1203-action-1")!;

  try {
    const [, bankMs] = await timed(() => store.ensureBank());
    report("auth + create bank", "PASS", `${bankId} in ${bankMs} ms`);

    for (const s of seeds) {
      const [, ms] = await timed(() => store.retain(s));
      report(`retain ${s.documentId}`, "INFO", `${ms} ms`);
    }

    const query = "checkout 5xx spike right after a deploy";
    const [raw, recallMs] = await timed(() =>
      client.recall(bankId, query, { types: ["world", "experience"], budget: "mid", maxTokens: 4096 }),
    );
    report("raw recall", raw.results.length ? "PASS" : "FAIL", `${raw.results.length} facts in ${recallMs} ms`);
    const facts: RecallResult[] = raw.results;
    const withDoc = facts.filter((f) => f.document_id).length;
    const withMeta = facts.filter((f) => f.metadata?.[RECORD_KEY]).length;
    const withTags = facts.filter((f) => (f.tags ?? []).includes("rewind")).length;
    report("facts carry document_id", withDoc === facts.length ? "PASS" : "FAIL", `${withDoc}/${facts.length}`);
    report("facts carry our metadata", withMeta === facts.length ? "PASS" : "FAIL", `${withMeta}/${facts.length}`);
    report("facts carry our tags", withTags === facts.length ? "PASS" : "FAIL", `${withTags}/${facts.length}`);
    for (const f of facts.slice(0, 4)) report("sample fact", "INFO", `[${f.document_id}] ${f.text.slice(0, 110)}`);

    const recalled = await store.recall(query);
    const back = recalled.find((r) => r.documentId === rollback.documentId);
    report("adapter recall finds the rollback", back ? "PASS" : "FAIL", recalled.map((r) => `${r.recallRank}:${r.documentId}`).join(", ") || "none");
    if (back) {
      const sim = new Simulation(deploymentRegression, 42);
      sim.advance(5);
      const snap = sim.snapshot();
      const a = assessMemory(back, snap, { now: new Date(snap.takenAt), integrityKey: key });
      report("round-tripped record passes the gates", a.verdict === "trusted" ? "PASS" : "FAIL", `${a.verdict} ${a.reasons.join("; ")}`);
    }

    const redisOnly = await store.recall("checkout errors", { tags: ["service:redis"] });
    const onlyRedis = redisOnly.length > 0 && redisOnly.every((r) => r.fingerprint.service === "redis");
    report("tag filter (service:redis)", onlyRedis ? "PASS" : "FAIL", redisOnly.map((r) => r.documentId).join(", ") || "none");

    const restarted = new HindsightMemoryStore(client, new InMemoryTrustLedger(), { bankId });
    const listed = await restarted.list();
    report("memories are listed after a restart", listed.length === seeds.length ? "PASS" : "FAIL", `${listed.length}/${seeds.length}`);

    await store.setQuarantined(rollback.documentId, true);
    const held = await restarted.get(rollback.documentId);
    report("quarantine survives a restart", held?.status === "quarantined" ? "PASS" : "FAIL", held?.status ?? "not found");
    await store.setQuarantined(rollback.documentId, false);

    const canary = `CANARY${Date.now()}`;
    await store.retain({ ...rollback, content: `${rollback.content} ${canary}` });
    const afterReplace = await client.recall(bankId, `rollback checkout ${canary}`, { types: ["world", "experience"], maxTokens: 4096 });
    const docFacts = afterReplace.results.filter((f) => f.document_id === rollback.documentId);
    const hasCanary = docFacts.some((f) => f.text.includes(canary) || f.metadata?.[RECORD_KEY]?.includes(canary));
    report("re-retain replaces the document", hasCanary ? "PASS" : "INFO", `${docFacts.length} facts for the document after replace; canary ${hasCanary ? "seen" : "not seen (extraction may paraphrase; check manually)"}`);

    await client.updateDocument(bankId, rollback.documentId, { addTags: [INVALIDATED_TAG] });
    const afterTag = await client.recall(bankId, query, { types: ["world", "experience"], maxTokens: 4096 });
    const tagged = afterTag.results.filter((f) => f.document_id === rollback.documentId);
    const propagated = tagged.length > 0 && tagged.every((f) => (f.tags ?? []).includes(INVALIDATED_TAG));
    report("updateDocument tag reaches recalled facts", propagated ? "PASS" : "INFO", `${tagged.length} facts; ledger still enforces invalidation either way`);

    const [text, reflectMs] = await timed(() => store.reflect("What has caused checkout errors, and which fixes worked?"));
    report("reflect", text.length > 0 ? "PASS" : "FAIL", `${reflectMs} ms: ${text.replace(/\s+/g, " ").slice(0, 160)}`);
  } catch (err) {
    const e = err as Error & { statusCode?: number; details?: unknown };
    report("unexpected error", "FAIL", `${e.statusCode ?? ""} ${e.message} ${e.details ? JSON.stringify(e.details).slice(0, 300) : ""}`);
  } finally {
    if (process.env.KEEP_BANK !== "1") {
      await client.deleteBank(bankId).then(
        () => report("cleanup", "INFO", `deleted ${bankId}`),
        (e: Error) => report("cleanup", "FAIL", `could not delete ${bankId}: ${e.message}`),
      );
    }
  }

  const failed = results.filter((r) => r.outcome === "FAIL").length;
  console.log(`\n${failed ? `${failed} check(s) failed` : "All required checks passed"}.`);
  process.exit(failed ? 1 : 0);
}

void main();
