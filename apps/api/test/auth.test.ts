import { UnauthorizedException, type ExecutionContext } from "@nestjs/common";
import { describe, expect, it } from "vitest";
import { ApproverGuard } from "../src/auth/approver.guard";
import { AUTH_OFF_NAME, ApproverRegistry, parseApproverKeys } from "../src/auth/approvers";

const ALICE = "alice-key-0123456789abcdefghij";
const BOB = "bob-key-0123456789abcdefghijkl";
const registry = new ApproverRegistry(parseApproverKeys(`alice:${ALICE}, bob:${BOB}`));

function ctx(method: string, authorization?: string) {
  const req: { method: string; headers: Record<string, string | undefined>; approver?: string } = { method, headers: { authorization } };
  const c = { switchToHttp: () => ({ getRequest: () => req }) } as unknown as ExecutionContext;
  return { c, req };
}

describe("approver keys", () => {
  it("names the person whose key was sent, not anything the request claims", () => {
    expect(registry.identify(`Bearer ${ALICE}`)).toBe("alice");
    expect(registry.identify(`Bearer ${BOB}`)).toBe("bob");
    expect(registry.identify("Bearer wrong-key-0123456789abcdefgh")).toBeNull();
    expect(registry.identify(ALICE)).toBeNull(); // must be a Bearer token
    expect(registry.identify(undefined)).toBeNull();
  });

  it("rejects short keys, malformed entries and shared keys", () => {
    expect(() => parseApproverKeys("alice:short")).toThrow(/at least/);
    expect(() => parseApproverKeys(`${ALICE}`)).toThrow(/name:key/);
    expect(() => parseApproverKeys(`alice:${ALICE},bob:${ALICE}`)).toThrow(/same key/);
  });

  it("refuses to start in production without keys; open with a warning in dev", () => {
    expect(() => ApproverRegistry.fromEnv({ NODE_ENV: "production" })).toThrow(/APPROVER_KEYS/);
    const dev = ApproverRegistry.fromEnv({});
    expect(dev.enabled).toBe(false);
    expect(dev.identify(undefined)).toBe(AUTH_OFF_NAME);
  });

  it("guard: reads are open, changes need a valid key, and the approver is attached", () => {
    const guard = new ApproverGuard(registry);
    expect(guard.canActivate(ctx("GET").c)).toBe(true);
    expect(() => guard.canActivate(ctx("POST").c)).toThrow(UnauthorizedException);
    expect(() => guard.canActivate(ctx("POST", "Bearer nope-nope-nope-nope-nope-nope").c)).toThrow(UnauthorizedException);
    const ok = ctx("POST", `Bearer ${BOB}`);
    expect(guard.canActivate(ok.c)).toBe(true);
    expect(ok.req.approver).toBe("bob");
  });
});
