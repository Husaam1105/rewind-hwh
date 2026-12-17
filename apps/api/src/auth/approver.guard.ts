import { createParamDecorator, Injectable, UnauthorizedException, type CanActivate, type ExecutionContext } from "@nestjs/common";
import { ApproverRegistry } from "./approvers";

interface AuthedRequest {
  method: string;
  headers: Record<string, string | string[] | undefined>;
  approver?: string;
}

const READ_ONLY = new Set(["GET", "HEAD", "OPTIONS"]);

/** Every state-changing request must carry a valid approver key. Reads stay open. */
@Injectable()
export class ApproverGuard implements CanActivate {
  constructor(private readonly registry: ApproverRegistry) {}

  canActivate(ctx: ExecutionContext): boolean {
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    if (READ_ONLY.has(req.method.toUpperCase())) return true;
    const header = req.headers.authorization;
    const name = this.registry.identify(Array.isArray(header) ? header[0] : header);
    if (!name) throw new UnauthorizedException("approver key required: enter your key in the top bar of the web app");
    req.approver = name;
    return true;
  }
}

/** The authenticated approver's name, set by ApproverGuard. Use it for audit and "decided by". */
export const ApproverName = createParamDecorator((_: unknown, ctx: ExecutionContext): string => {
  const name = ctx.switchToHttp().getRequest<AuthedRequest>().approver;
  if (!name) throw new UnauthorizedException("approver key required");
  return name;
});
