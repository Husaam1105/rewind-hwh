import { Body, Controller, Get, HttpCode, Inject, NotFoundException, Param, Post, Query } from "@nestjs/common";
import { ActionName, ServiceName } from "@rewind/contracts";
import { assessMemory } from "@rewind/reliability";
import { ARCH_REV_4, SCENARIOS, Simulation } from "@rewind/simulator";
import { z } from "zod";
import { ApproverName } from "../auth/approver.guard";
import { STORE, type Store } from "../core/repositories";
import { parseBody } from "../core/validation";
import { MemoryService } from "./memory.service";

const Condition = z.string().regex(/^[a-z_]{2,30}$/);
const NoteBody = z
  .object({
    content: z.string().min(5).max(1000),
    service: ServiceName,
    symptoms: z.array(z.string().regex(/^[a-z0-9_]{2,40}$/)).max(8).default([]),
    claimedCause: z.object({ component: ServiceName, condition: Condition }).strict().optional(),
    action: z
      .object({ action: ActionName, target: ServiceName.optional(), parameters: z.record(z.string().max(60), z.union([z.string().max(100), z.number(), z.boolean()])).default({}) })
      .strict()
      .optional(),
  })
  .strict();

@Controller("memories")
export class MemoriesController {
  constructor(
    private readonly memory: MemoryService,
    @Inject(STORE) private readonly store: Store,
  ) {}

  /** Every memory with its source, trust state and today's verdict against the reference system. */
  @Get()
  async list(@Query("scenarioId") scenarioId?: string) {
    const scenario = SCENARIOS.find((s) => s.id === scenarioId) ?? SCENARIOS[0]!;
    const sim = new Simulation(scenario, 42, new Date());
    sim.advance(5);
    const snapshot = sim.snapshot();
    const now = new Date();
    const records = await this.memory.port.list();
    return {
      backend: this.memory.port.backend,
      againstScenario: scenario.id,
      memories: records
        .sort((a, b) => b.learnedAt.localeCompare(a.learnedAt))
        .map((m) => ({ memory: m, assessment: assessMemory(m, snapshot, { now, integrityKey: this.memory.integrityKey }) })),
    };
  }

  @Get("reflect")
  async reflect(@Query("q") q?: string) {
    const question = (q ?? "What keeps failing, which fixes worked, and what changed in the architecture?").slice(0, 300);
    return { question, answer: await this.memory.port.reflect(question), backend: this.memory.port.backend };
  }

  @Get(":id")
  async get(@Param("id") id: string) {
    const m = await this.memory.port.get(id);
    if (!m) throw new NotFoundException(`memory ${id} not found`);
    return m;
  }

  /** A judge's or engineer's note. It is stored as an informal note and assessed like any memory. */
  @Post("notes")
  async note(@Body() body: unknown, @ApproverName() approver: string) {
    const b = parseBody(NoteBody, body);
    const svc = ARCH_REV_4.services.find((s) => s.name === b.service);
    const record = await this.memory.addNote({
      content: b.content,
      service: b.service,
      symptoms: b.symptoms,
      claimedCause: b.claimedCause,
      action: b.action,
      architectureRevision: ARCH_REV_4.architectureRevision,
      version: svc?.version ?? "unknown",
      configHash: svc?.configHash ?? "unknown",
      author: approver,
    });
    await this.store.audit({ at: new Date().toISOString(), actor: approver, action: "memory.note", target: record.documentId });
    return record;
  }

  private async setQuarantined(id: string, quarantined: boolean, approver: string) {
    if (!(await this.memory.port.get(id))) throw new NotFoundException(`memory ${id} not found`);
    await this.memory.port.setQuarantined(id, quarantined);
    await this.store.audit({ at: new Date().toISOString(), actor: approver, action: `memory.${quarantined ? "quarantine" : "restore"}`, target: id });
    return { documentId: id, quarantined };
  }

  @Post(":id/quarantine")
  @HttpCode(200)
  quarantine(@Param("id") id: string, @ApproverName() approver: string) {
    return this.setQuarantined(id, true, approver);
  }

  @Post(":id/restore")
  @HttpCode(200)
  restore(@Param("id") id: string, @ApproverName() approver: string) {
    return this.setQuarantined(id, false, approver);
  }
}
