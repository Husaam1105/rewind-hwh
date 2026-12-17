import { describe, expect, it } from "vitest";
import { assessMemory } from "@rewind/reliability";
import { SCENARIOS, Simulation } from "@rewind/simulator";
import { toMemoryRecord } from "../src/simulator/seed";

const KEY = "test-integrity-key-0123456789";

// Every seed memory must get the verdict the team expects. If a weight or gate changes and
// this fails, the demo story changed: decide deliberately, then update the scenario.
describe("seed memories get their expected verdicts", () => {
  for (const scenario of SCENARIOS) {
    for (const seed of scenario.seedMemories) {
      it(`${scenario.id}: ${seed.documentId} is ${seed.expectedVerdict}`, () => {
        const sim = new Simulation(scenario, 42);
        sim.advance(5);
        const snapshot = sim.snapshot();
        const a = assessMemory(toMemoryRecord(seed, KEY), snapshot, { now: new Date(snapshot.takenAt), integrityKey: KEY });
        expect(a.verdict, a.reasons.join("; ")).toBe(seed.expectedVerdict);
      });
    }
  }
});
