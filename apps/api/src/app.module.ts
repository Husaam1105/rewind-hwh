import { Module } from "@nestjs/common";
import { HealthController } from "./health.controller";
import { MemoryModule } from "./memory/memory.module";
import { SimulatorModule } from "./simulator/simulator.module";

// Modules still to add (see the blueprint, section 18): incidents (LangGraph investigate and
// execute graphs + SSE), band (war room and approvals), evaluation (learning sequence runner).
@Module({
  imports: [MemoryModule, SimulatorModule],
  controllers: [HealthController],
})
export class AppModule {}
