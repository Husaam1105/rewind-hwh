import { Controller, Get, NotFoundException, Param, Query } from "@nestjs/common";
import type { MemoryAssessment, SystemSnapshot } from "@rewind/contracts";
import { assessMemory } from "@rewind/reliability";
import { SCENARIOS, Simulation } from "@rewind/simulator";
import { integrityKey } from "../config/integrity-key";
import { toMemoryRecord } from "./seed";

@Controller("sim")
export class SimulatorController {
  @Get("scenarios")
  list(): { id: string; title: string; architectureRevision: string }[] {
    return SCENARIOS.map((s) => ({ id: s.id, title: s.title, architectureRevision: s.topology.architectureRevision }));
  }

  /**
   * Dev endpoint for building the UI before agents exist: the scenario's live snapshot, a few
   * log lines, and the reliability verdict for each of its seed memories.
   */
  @Get("scenarios/:id/preview")
  preview(
    @Param("id") id: string,
    @Query("seed") seed = process.env.SIM_SEED ?? "42",
  ): { snapshot: SystemSnapshot; logs: string[]; verdicts: (MemoryAssessment & { expected: string })[] } {
    const scenario = SCENARIOS.find((s) => s.id === id);
    if (!scenario) throw new NotFoundException(`unknown scenario ${id}`);
    const sim = new Simulation(scenario, Number(seed));
    sim.advance(5);
    const snapshot = sim.snapshot();
    const now = new Date(snapshot.takenAt);
    const verdicts = scenario.seedMemories.map((m) => ({
      ...assessMemory(toMemoryRecord(m), snapshot, { now, integrityKey: integrityKey() }),
      expected: m.expectedVerdict,
    }));
    return { snapshot, logs: sim.logs().map((l) => `[${l.service}] ${l.level} ${l.message}`), verdicts };
  }
}
