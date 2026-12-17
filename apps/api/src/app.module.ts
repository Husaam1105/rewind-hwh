import { Module } from "@nestjs/common";
import { AuthModule } from "./auth/auth.module";
import { CoreModule } from "./core/core.module";
import { ExperimentsModule } from "./experiments/experiments.module";
import { HealthController } from "./health.controller";
import { IncidentsModule } from "./incidents/incidents.module";
import { MemoriesModule } from "./memory/memories.module";
import { SimulatorModule } from "./simulator/simulator.module";

@Module({
  imports: [AuthModule, CoreModule, IncidentsModule, MemoriesModule, SimulatorModule, ExperimentsModule],
  controllers: [HealthController],
})
export class AppModule {}
