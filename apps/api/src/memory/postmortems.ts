import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { MemoryRecord } from "@rewind/contracts";
import type { SeedMemory } from "@rewind/simulator";

/** Walk up from here to the repo root (the folder with pnpm-workspace.yaml). */
export function repoRoot(start = __dirname): string {
  let dir = start;
  for (let i = 0; i < 8; i++) {
    if (existsSync(join(dir, "pnpm-workspace.yaml"))) return dir;
    dir = dirname(dir);
  }
  return process.cwd();
}

export type LessonSeed = Omit<SeedMemory, "expectedVerdict">;

/**
 * Lessons from real public postmortems (memories/postmortems/*.json): paraphrased, each with its
 * source URL. Files that fail the contract schema are skipped and reported, never half-loaded.
 */
export function loadPostmortemLessons(dir = process.env.MEMORIES_DIR ?? join(repoRoot(), "memories", "postmortems")): {
  lessons: LessonSeed[];
  errors: string[];
} {
  const lessons: LessonSeed[] = [];
  const errors: string[] = [];
  if (!existsSync(dir)) return { lessons, errors: [`${dir} not found`] };
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".json")).sort()) {
    try {
      const raw = JSON.parse(readFileSync(join(dir, f), "utf8")) as LessonSeed;
      MemoryRecord.parse({ ...raw, storedHash: "check" });
      if (raw.provenance !== "postmortem" || !raw.sourceUrl?.startsWith("https://")) throw new Error("needs postmortem provenance and an https sourceUrl");
      lessons.push(raw);
    } catch (err) {
      errors.push(`${f}: ${(err as Error).message.slice(0, 200)}`);
    }
  }
  return { lessons, errors };
}
