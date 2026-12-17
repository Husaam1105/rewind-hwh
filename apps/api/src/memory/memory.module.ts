import { Module } from "@nestjs/common";
import { InMemoryMemoryStore } from "./in-memory.store";
import { MEMORY_PORT } from "./memory.port";

// Swap useClass for the Hindsight adapter once hour-0 checks pass (e.g. MEMORY_BACKEND=hindsight).
@Module({
  providers: [{ provide: MEMORY_PORT, useClass: InMemoryMemoryStore }],
  exports: [MEMORY_PORT],
})
export class MemoryModule {}
