import { Inject, Injectable, Logger, NotFoundException, type OnApplicationBootstrap } from "@nestjs/common";
import { ExperimentRun, type ArmName, type GateName } from "@rewind/contracts";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PolicyReasoner } from "../agents/policy.reasoner";
import type { Reasoner } from "../agents/types";
import { memoryPortFromEnv, INTEGRITY_KEY, REASONER } from "../core/core.module";
import { STORE, type Store } from "../core/repositories";
import { repoRoot } from "../memory/postmortems";
import { runSequence } from "./runner";

export const GATES: GateName[] = ["provenance", "integrity", "content", "status", "target", "contradiction"];

export interface SequenceRequest {
  arms: ArmName[];
  seeds: number[];
  ablation: boolean;
  diagnoser: "policy" | "llm";
  memory: "memory" | "hindsight";
}

export function resultsDir(): string {
  return process.env.EXPERIMENTS_DIR ?? join(repoRoot(), "experiments", "results");
}

/** Write a run as JSON (the source the learning chart reads when the API restarts). */
export function writeRunFile(run: ExperimentRun, dir = resultsDir()): string {
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  const name = `${run.startedAt.slice(0, 10)}-${run.arm}${run.disabledGates.length ? `-no-${run.disabledGates.join("-")}` : ""}-seed${run.seed}-${run.runId.split("-").pop()}.json`;
  writeFileSync(join(dir, name), JSON.stringify(run, null, 2));
  return name;
}

export async function runBatch(
  req: SequenceRequest,
  deps: { integrityKey: string; reasoner: Reasoner; onRun?: (r: ExperimentRun) => Promise<void> | void; log?: (m: string) => void },
): Promise<ExperimentRun[]> {
  const reasoner = req.diagnoser === "llm" ? deps.reasoner : new PolicyReasoner();
  const memoryFactory = req.memory === "hindsight" ? (ledger: Parameters<typeof memoryPortFromEnv>[0], runId: string) => memoryPortFromEnv(ledger, `rewind-exp-${runId}`, { ...process.env, MEMORY_BACKEND: "hindsight" }) : undefined;
  const plan: { arm: ArmName; seed: number; disabledGates: GateName[] }[] = [];
  for (const seed of req.seeds) for (const arm of req.arms) plan.push({ arm, seed, disabledGates: [] });
  if (req.ablation) for (const g of GATES) plan.push({ arm: "rewind", seed: req.seeds[0] ?? 1, disabledGates: [g] });
  const runs: ExperimentRun[] = [];
  for (const p of plan) {
    deps.log?.(`running ${p.arm} seed ${p.seed}${p.disabledGates.length ? ` without ${p.disabledGates.join(",")}` : ""}`);
    const run = await runSequence({ ...p, reasoner, integrityKey: deps.integrityKey, memoryFactory });
    runs.push(run);
    await deps.onRun?.(run);
  }
  return runs;
}

@Injectable()
export class ExperimentsService implements OnApplicationBootstrap {
  private readonly log = new Logger("Experiments");
  private readonly jobs = new Map<string, { status: "running" | "done" | "failed"; runIds: string[]; error?: string; startedAt: string }>();

  constructor(
    @Inject(STORE) private readonly store: Store,
    @Inject(INTEGRITY_KEY) private readonly key: string,
    @Inject(REASONER) private readonly reasoner: Reasoner,
  ) {}

  /** Load recorded runs from experiments/results so the chart has data after a restart. */
  async onApplicationBootstrap(): Promise<void> {
    const dir = resultsDir();
    if (!existsSync(dir)) return;
    let n = 0;
    for (const f of readdirSync(dir).filter((x) => x.endsWith(".json"))) {
      const parsed = ExperimentRun.safeParse(JSON.parse(readFileSync(join(dir, f), "utf8")));
      if (parsed.success) {
        await this.store.saveRun(parsed.data);
        n++;
      } else this.log.warn(`skipped ${f}: not a valid run`);
    }
    if (n) this.log.log(`Loaded ${n} recorded experiment runs from ${dir}`);
  }

  start(req: SequenceRequest): { jobId: string } {
    const jobId = `job-${Date.now().toString(36)}`;
    const job = { status: "running" as "running" | "done" | "failed", runIds: [] as string[], startedAt: new Date().toISOString(), error: undefined as string | undefined };
    this.jobs.set(jobId, job);
    void runBatch(req, {
      integrityKey: this.key,
      reasoner: this.reasoner,
      log: (m) => this.log.log(m),
      onRun: async (run) => {
        await this.store.saveRun(run);
        if (process.env.EXPERIMENTS_WRITE_FILES !== "false") writeRunFile(run);
        job.runIds.push(run.runId);
      },
    })
      .then(() => (job.status = "done"))
      .catch((err: Error) => {
        job.status = "failed";
        job.error = err.message;
        this.log.error(err.stack);
      });
    return { jobId };
  }

  job(id: string) {
    const j = this.jobs.get(id);
    if (!j) throw new NotFoundException(`job ${id} not found`);
    return j;
  }

  runs() {
    return this.store.listRuns();
  }

  async run(id: string) {
    const r = await this.store.getRun(id);
    if (!r) throw new NotFoundException(`run ${id} not found`);
    return r;
  }
}
