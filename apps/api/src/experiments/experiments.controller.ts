import { Body, Controller, Get, HttpCode, Inject, Param, Post } from "@nestjs/common";
import { ArmName } from "@rewind/contracts";
import { z } from "zod";
import { ApproverName } from "../auth/approver.guard";
import { STORE, type Store } from "../core/repositories";
import { parseBody } from "../core/validation";
import { ExperimentsService } from "./experiments.service";

const SequenceBody = z
  .object({
    arms: z.array(ArmName).min(1).max(3).default(["no_memory", "raw_memory", "rewind"]),
    seeds: z.array(z.number().int().min(0).max(1_000_000)).min(1).max(5).default([1]),
    ablation: z.boolean().default(false),
    diagnoser: z.enum(["policy", "llm"]).default("policy"),
    memory: z.enum(["memory", "hindsight"]).default("memory"),
  })
  .strict();

@Controller("experiments")
export class ExperimentsController {
  constructor(
    private readonly experiments: ExperimentsService,
    @Inject(STORE) private readonly store: Store,
  ) {}

  @Post("sequence")
  @HttpCode(202)
  async start(@Body() body: unknown, @ApproverName() approver: string) {
    const req = parseBody(SequenceBody, body);
    const job = this.experiments.start(req);
    await this.store.audit({ at: new Date().toISOString(), actor: approver, action: "experiments.sequence", target: job.jobId, detail: `${req.arms.join(",")} diagnoser=${req.diagnoser} memory=${req.memory}` });
    return job;
  }

  @Get("jobs/:id")
  job(@Param("id") id: string) {
    return this.experiments.job(id);
  }

  @Get()
  runs() {
    return this.experiments.runs();
  }

  @Get(":id")
  run(@Param("id") id: string) {
    return this.experiments.run(id);
  }
}
