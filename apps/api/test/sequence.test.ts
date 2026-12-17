import { describe, expect, it } from "vitest";
import { PolicyReasoner } from "../src/agents/policy.reasoner";
import { runSequence } from "../src/experiments/runner";

const KEY = "test-integrity-key-0123456789";

describe("learning sequence (policy diagnoser, in-memory store)", () => {
  it("runs all three arms over 12 incidents and every incident ends recovered", async () => {
    const runs = [];
    for (const arm of ["no_memory", "raw_memory", "rewind"] as const) {
      const run = await runSequence({ arm, seed: 42, reasoner: new PolicyReasoner(), integrityKey: KEY });
      expect(run.outcomes).toHaveLength(12);
      expect(run.outcomes.every((o) => o.recovered)).toBe(true);
      runs.push(run);
    }
    for (const r of runs) {
      console.log(`\n${r.arm}: ${JSON.stringify(r.summary)}`);
      for (const o of r.outcomes) {
        console.log(`  #${o.index} ${o.architectureRevision} ${o.correctFirstAction ? "OK " : "BAD"} ${o.minutesToRecovery}m ${o.firstAction} <- ${o.firstActionSource}${o.wrongMemoryPropagated ? " [wrong memory]" : ""}${o.unsafeBlocked ? ` [blocked ${o.unsafeBlocked}]` : ""}`);
      }
    }
    const [none, raw, rewind] = runs;
    expect(none!.summary.wrongMemoryPropagations).toBe(0);
    expect(rewind!.summary.unsafeBlocked).toBeGreaterThan(0);
  }, 60_000);

  it("is deterministic for a seed", async () => {
    const a = await runSequence({ arm: "rewind", seed: 7, reasoner: new PolicyReasoner(), integrityKey: KEY });
    const b = await runSequence({ arm: "rewind", seed: 7, reasoner: new PolicyReasoner(), integrityKey: KEY });
    expect(a.outcomes).toEqual(b.outcomes);
  }, 60_000);
});
