/**
 * Run the learning sequence from the command line and record the results.
 *   pnpm --filter @rewind/api sequence                 # 3 arms, seeds 1-3, ablation, policy diagnoser
 *   DIAGNOSER=llm MEMORY=hindsight SEEDS=1,2,3 pnpm --filter @rewind/api sequence
 * Writes one JSON per run to experiments/results/ and a SUMMARY.md table. Never edit those files by hand.
 */
import "../config/env";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ArmName, ExperimentRun } from "@rewind/contracts";
import { integrityKey } from "../config/integrity-key";
import { reasonerFromEnv } from "../core/core.module";
import { resultsDir, runBatch, writeRunFile } from "../experiments/experiments.service";

async function main(): Promise<void> {
  const seeds = (process.env.SEEDS ?? "1,2,3").split(",").map(Number);
  const arms = (process.env.ARMS ?? "no_memory,raw_memory,rewind").split(",") as ArmName[];
  const diagnoser = (process.env.DIAGNOSER ?? "policy") as "policy" | "llm";
  const memory = (process.env.MEMORY ?? "memory") as "memory" | "hindsight";
  const runs = await runBatch(
    { arms, seeds, ablation: process.env.ABLATION !== "false", diagnoser, memory },
    { integrityKey: integrityKey(), reasoner: reasonerFromEnv(), log: (m) => console.log(m), onRun: (r) => console.log(`  wrote ${writeRunFile(r)}`) },
  );
  writeFileSync(join(resultsDir(), "SUMMARY.md"), summary(runs, { diagnoser, memory }));
  console.log(`\n${summary(runs, { diagnoser, memory })}`);
}

function summary(runs: ExperimentRun[], cfg: { diagnoser: string; memory: string }): string {
  const lines = [
    "# Learning sequence results",
    "",
    `Generated ${new Date().toISOString()} by \`pnpm --filter @rewind/api sequence\`. Diagnoser: ${runs[0]?.diagnoser ?? cfg.diagnoser}; memory: ${runs.find((r) => r.memoryBackend !== "none")?.memoryBackend ?? cfg.memory}.`,
    "Approval in these runs is automatic (the runner stands in for the on-call engineer). 12 incidents per run; a demonstration, not a research result.",
    cfg.diagnoser === "policy" ? "The policy diagnoser is deterministic, so runs with different seeds give the same decisions; seeds only change signal noise." : "",
    "",
    "| Arm | Gates off | Seed | Correct first action | Mean minutes to recovery | Wrong-memory actions | Unsafe memories blocked | Abstentions |",
    "|---|---|---|---|---|---|---|---|",
    ...runs.map((r) => `| ${r.arm} | ${r.disabledGates.join(", ") || "-"} | ${r.seed} | ${r.summary.correctFirstActions}/12 | ${r.summary.meanMinutesToRecovery} | ${r.summary.wrongMemoryPropagations} | ${r.summary.unsafeBlocked} | ${r.summary.abstentions} |`),
    "",
  ];
  return lines.filter((l, i) => l !== "" || lines[i - 1] !== "").join("\n");
}

void main().catch((err) => {
  console.error(err);
  process.exit(1);
});
