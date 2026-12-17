import { Controller, Get, Inject } from "@nestjs/common";
import type { Reasoner } from "./agents/types";
import { WAR_ROOM, type WarRoom } from "./band/war-room";
import { ApproverRegistry } from "./auth/approvers";
import { REASONER } from "./core/core.module";
import { STORE, type Store } from "./core/repositories";
import { MemoryService } from "./memory/memory.service";

/** Which real services are connected and which fallbacks are in use. No secrets. */
@Controller("health")
export class HealthController {
  constructor(
    private readonly memory: MemoryService,
    @Inject(WAR_ROOM) private readonly warRoom: WarRoom,
    @Inject(REASONER) private readonly reasoner: Reasoner,
    @Inject(STORE) private readonly store: Store,
    private readonly approvers: ApproverRegistry,
  ) {}

  @Get()
  health() {
    return {
      ok: true,
      service: "rewind-api",
      memory: this.memory.port.backend,
      warRoom: this.warRoom.mode,
      diagnoser: this.reasoner.name,
      store: this.store.kind,
      auth: this.approvers.enabled ? "on" : "off",
    };
  }
}
