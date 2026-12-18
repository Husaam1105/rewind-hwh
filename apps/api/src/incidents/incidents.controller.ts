import { Body, Controller, Get, HttpCode, Param, Post, Sse, type MessageEvent } from "@nestjs/common";
import { map, type Observable } from "rxjs";
import { ActionName, ServiceName } from "@rewind/contracts";
import { z } from "zod";
import { ApproverName } from "../auth/approver.guard";
import { EventBus } from "../core/event-bus";
import { parseBody } from "../core/validation";
import { IncidentsService } from "./incidents.service";

const OpenBody = z.object({ scenarioId: z.string().max(80), seed: z.number().int().min(0).max(1_000_000).optional() }).strict();
const DecisionBody = z
  .object({
    decision: z.enum(["approve", "reject"]),
    proposalHash: z.string().max(80),
    stateVersion: z.number().int().nonnegative(),
    reason: z.string().max(500).optional(),
  })
  .strict();

const ManualFixBody = z
  .object({
    action: ActionName,
    target: ServiceName,
    parameters: z.record(z.string().max(60), z.union([z.string().max(100), z.number(), z.boolean()])).default({}),
  })
  .strict();

@Controller()
export class IncidentsController {
  constructor(
    private readonly incidents: IncidentsService,
    private readonly bus: EventBus,
  ) {}

  @Post("incidents")
  async open(@Body() body: unknown, @ApproverName() approver: string) {
    const b = parseBody(OpenBody, body);
    const incident = await this.incidents.open(b.scenarioId, b.seed, approver);
    await this.incidents.startInvestigation(incident.incidentId);
    return incident;
  }

  @Get("incidents")
  list() {
    return this.incidents.list();
  }

  @Get("incidents/:id")
  get(@Param("id") id: string) {
    return this.incidents.get(id);
  }

  @Get("incidents/:id/events")
  events(@Param("id") id: string) {
    return this.incidents.events(id);
  }

  @Get("incidents/:id/memories")
  async memories(@Param("id") id: string) {
    const i = await this.incidents.get(id);
    return { recalled: i.recalled, assessments: i.assessments };
  }

  @Get("incidents/:id/signals")
  signals(@Param("id") id: string) {
    return this.incidents.signals(id) ?? { snapshot: null, metrics: [], logs: [], minute: 0 };
  }

  @Post("incidents/:id/investigations")
  @HttpCode(202)
  investigate(@Param("id") id: string, @ApproverName() approver: string) {
    return this.incidents.startInvestigation(id, approver);
  }

  /** Server-sent events: past events first, then live ones. */
  @Sse("incidents/:id/stream")
  stream(@Param("id") id: string): Observable<MessageEvent> {
    return this.bus.replay(id).pipe(map((e) => ({ data: e, id: String(e.seq), type: "incident-event" })));
  }

  @Post("proposals/:id/decision")
  @HttpCode(200)
  decide(@Param("id") id: string, @Body() body: unknown, @ApproverName() approver: string) {
    const b = parseBody(DecisionBody, body);
    return this.incidents.decide(id, { ...b, decidedBy: approver, channel: "web" });
  }

  @Post("incidents/:id/manual-fix")
  @HttpCode(200)
  manualFix(@Param("id") id: string, @Body() body: unknown, @ApproverName() approver: string) {
    const b = parseBody(ManualFixBody, body);
    return this.incidents.recordManualFix(id, { action: b.action, target: b.target, parameters: b.parameters }, approver);
  }

  @Post("incidents/:id/faults/:faultId")
  inject(@Param("id") id: string, @Param("faultId") faultId: string, @ApproverName() approver: string) {
    return this.incidents.injectFault(id, faultId, approver);
  }
}
