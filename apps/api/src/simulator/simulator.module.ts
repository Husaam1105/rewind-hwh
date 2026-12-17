import { Module } from "@nestjs/common";
import { IncidentsModule } from "../incidents/incidents.module";
import { SeedService } from "./seed.service";
import { SimulatorController } from "./simulator.controller";

@Module({ imports: [IncidentsModule], controllers: [SimulatorController], providers: [SeedService] })
export class SimulatorModule {}
