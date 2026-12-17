import { Body, Controller, Get, HttpCode, Param, Post } from "@nestjs/common";
import { ArmName } from "@rewind/contracts";
import { z } from "zod";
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
  constructor(private readonly experiments: ExperimentsService) {}

  @Post("sequence")
  @HttpCode(202)
  start(@Body() body: unknown) {
    return this.experiments.start(parseBody(SequenceBody, body));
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
