import { Injectable, Logger, type OnApplicationBootstrap } from "@nestjs/common";
import { SCENARIOS } from "@rewind/simulator";
import { MemoryService } from "../memory/memory.service";
import { loadPostmortemLessons } from "../memory/postmortems";

/**
 * Seeds the live bank with every scenario's seed memories (trusted, stale and poisoned on purpose)
 * and the real postmortem lessons. Idempotent: same document ids replace themselves.
 * Runs at boot for the in-memory backend; for Hindsight call POST /api/sim/seed once.
 */
@Injectable()
export class SeedService implements OnApplicationBootstrap {
  private readonly log = new Logger("Seed");
  constructor(private readonly memory: MemoryService) {}

  async onApplicationBootstrap(): Promise<void> {
    const auto = process.env.SEED_ON_BOOT ?? (this.memory.port.backend === "in-memory" ? "true" : "false");
    if (auto !== "true") return;
    const r = await this.seed();
    this.log.log(`Seeded ${r.scenarioMemories} scenario memories and ${r.postmortemLessons} postmortem lessons`);
  }

  async seed(): Promise<{ scenarioMemories: number; postmortemLessons: number; errors: string[] }> {
    const seen = new Set<string>();
    const scenarioSeeds = SCENARIOS.flatMap((s) => s.seedMemories).filter((m) => (seen.has(m.documentId) ? false : (seen.add(m.documentId), true)));
    await this.memory.seed(scenarioSeeds);
    const { lessons, errors } = loadPostmortemLessons();
    await this.memory.seed(lessons);
    for (const e of errors) this.log.warn(`postmortem lesson skipped: ${e}`);
    return { scenarioMemories: scenarioSeeds.length, postmortemLessons: lessons.length, errors };
  }
}
