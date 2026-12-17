import { createHash, timingSafeEqual } from "node:crypto";

/**
 * Approver keys: who may change state through the HTTP API (open incidents, approve or reject,
 * record manual fixes, change memory trust, reset the simulator, run experiments).
 *
 * APPROVER_KEYS="alice:<key>,bob:<key>" gives each person their own key, so the audit log names
 * the person the key belongs to, never a name the request claims. Keys need 24+ characters.
 *
 * With no keys set, the API is open for local development (with a warning). In production
 * (NODE_ENV=production) the API refuses to start without keys.
 */
export interface Approver {
  name: string;
  key: string;
}

export const MIN_KEY_LENGTH = 24;
export const AUTH_OFF_NAME = "local dev (auth off)";

export function parseApproverKeys(raw: string | undefined): Approver[] {
  if (!raw?.trim()) return [];
  const approvers = raw.split(",").map((entry, i) => {
    const at = entry.indexOf(":");
    const name = entry.slice(0, at).trim();
    const key = entry.slice(at + 1).trim();
    if (at < 1 || !/^[\w .-]{1,40}$/.test(name)) throw new Error(`APPROVER_KEYS entry ${i + 1} must be "name:key" with a short name`);
    if (key.length < MIN_KEY_LENGTH) throw new Error(`APPROVER_KEYS key for "${name}" must be at least ${MIN_KEY_LENGTH} characters`);
    return { name, key };
  });
  const keys = new Set(approvers.map((a) => a.key));
  if (keys.size !== approvers.length) throw new Error("APPROVER_KEYS has the same key twice; give each person their own");
  return approvers;
}

const digest = (s: string) => createHash("sha256").update(s).digest();

export class ApproverRegistry {
  private readonly approvers: { name: string; digest: Buffer }[];

  constructor(approvers: Approver[]) {
    this.approvers = approvers.map((a) => ({ name: a.name, digest: digest(a.key) }));
  }

  static fromEnv(env: NodeJS.ProcessEnv = process.env): ApproverRegistry {
    const approvers = parseApproverKeys(env.APPROVER_KEYS);
    if (approvers.length === 0) {
      if (env.NODE_ENV === "production") throw new Error("APPROVER_KEYS must be set in production (name:key,name:key)");
      console.warn("APPROVER_KEYS not set: the API accepts changes from anyone. Set keys before any shared or public demo.");
    }
    return new ApproverRegistry(approvers);
  }

  get enabled(): boolean {
    return this.approvers.length > 0;
  }

  /** The approver a bearer token belongs to, or null. Compares every key in constant time. */
  identify(authorization: string | undefined): string | null {
    if (!this.enabled) return AUTH_OFF_NAME;
    const m = /^Bearer (.+)$/.exec(authorization ?? "");
    if (!m) return null;
    const given = digest(m[1]!.trim());
    let found: string | null = null;
    for (const a of this.approvers) if (timingSafeEqual(a.digest, given) && found === null) found = a.name;
    return found;
  }
}
