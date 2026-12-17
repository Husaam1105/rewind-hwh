import { Controller, Get, Global, Headers, Module, UnauthorizedException } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import { ApproverGuard } from "./approver.guard";
import { ApproverRegistry } from "./approvers";

@Controller("auth")
export class AuthController {
  constructor(private readonly registry: ApproverRegistry) {}

  /** Lets the web app check a key before using it. Returns the name the key belongs to. */
  @Get("whoami")
  whoami(@Headers("authorization") authorization?: string) {
    const name = this.registry.identify(authorization);
    if (!name) throw new UnauthorizedException("unknown approver key");
    return { name, authEnabled: this.registry.enabled };
  }
}

@Global()
@Module({
  controllers: [AuthController],
  providers: [{ provide: ApproverRegistry, useFactory: () => ApproverRegistry.fromEnv() }, { provide: APP_GUARD, useClass: ApproverGuard }],
  exports: [ApproverRegistry],
})
export class AuthModule {}
