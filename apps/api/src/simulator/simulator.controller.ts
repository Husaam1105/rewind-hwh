import { Controller, Get, HttpCode, Inject, NotFoundException, Param, Post, Query } from "@nestjs/common";
import type { MemoryAssessment, SystemSnapshot } from "@rewind/contracts";
import { assessMemory } from "@rewind/reliability";
import { FAULT_CATALOG, LEARNING_SEQUENCE, SCENARIOS, Simulation } from "@rewind/simulator";
import { ApproverName } from "../auth/approver.guard";
import { integrityKey } from "../config/integrity-key";
import { STORE, type Store } from "../core/repositories";
import { IncidentsService } from "../incidents/incidents.service";
import { SeedService } from "./seed.service";
import { toMemoryRecord } from "./seed";

@Controller("sim")
export class SimulatorController {
  constructor(
    private readonly incidents: IncidentsService,
    private readonly seeder: SeedService,
    @Inject(STORE) private readonly store: Store,
  ) {}

  @Get("scenarios")
  list() {
    return SCENARIOS.map((s) => ({
      id: s.id,
      title: s.title,
      architectureRevision: s.topology.architectureRevision,
      services: s.topology.services.map((x) => x.name),
      fix: s.fix,
      seedMemories: s.seedMemories.map((m) => ({ documentId: m.documentId, provenance: m.provenance, expectedVerdict: m.expectedVerdict })),
    }));
  }

  @Get("faults")
  faults() {
    return FAULT_CATALOG.map((f) => ({ id: f.id, service: f.service, condition: f.condition, symptoms: f.symptoms }));
  }

  @Get("sequence")
  sequence() {
    return LEARNING_SEQUENCE.map((s) => ({
      index: s.index,
      week: s.week,
      scenarioId: s.scenario.id,
      title: s.scenario.title,
      architectureRevision: s.scenario.topology.architectureRevision,
      note: s.note,
      planted: [...s.plant, ...(s.tamper ?? [])].map((p) => p.documentId),
    }));
  }

  /** Snapshot, logs and seed-memory verdicts without opening an incident (UI development, judges). */
  @Get("scenarios/:id/preview")
  preview(@Param("id") id: string, @Query("seed") seed = process.env.SIM_SEED ?? "42"): {
    snapshot: SystemSnapshot;
    logs: string[];
    verdicts: (MemoryAssessment & { expected: string })[];
  } {
    const scenario = SCENARIOS.find((s) => s.id === id);
    if (!scenario) throw new NotFoundException(`unknown scenario ${id}`);
    const sim = new Simulation(scenario, Number(seed));
    sim.advance(5);
    const snapshot = sim.snapshot();
    const now = new Date(snapshot.takenAt);
    const key = integrityKey();
    const verdicts = scenario.seedMemories.map((m) => ({
      ...assessMemory(toMemoryRecord(m, key), snapshot, { now, integrityKey: key }),
      expected: m.expectedVerdict,
    }));
    return { snapshot, logs: sim.logs().map((l) => `[${l.service}] ${l.level} ${l.message}`), verdicts };
  }

  /** Open an incident for a scenario and start the agents (the demo's "alert fires"). */
  @Post("scenarios/:id/start")
  async start(@Param("id") id: string, @ApproverName() approver: string) {
    const incident = await this.incidents.open(id, undefined, approver);
    await this.incidents.startInvestigation(incident.incidentId);
    return incident;
  }

  @Post("seed")
  @HttpCode(200)
  async seed(@ApproverName() approver: string) {
    const result = await this.seeder.seed();
    await this.store.audit({ at: new Date().toISOString(), actor: approver, action: "sim.seed", target: "memory" });
    return result;
  }

  @Post("reset")
  @HttpCode(200)
  async reset(@ApproverName() approver: string) {
    const retired = await this.incidents.reset(approver);
    return { reset: true, retired, note: "Open incidents retired and live simulations cleared. Memory is kept; run POST /api/sim/seed to re-seed." };
  }
}
