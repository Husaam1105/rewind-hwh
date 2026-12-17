import type { AgentName } from "@rewind/contracts";

export type Participant = AgentName | "engineer";

export interface InboundDecision {
  text: string;
  sender: string;
  messageId: string;
}

/**
 * The incident war room. "band" posts each agent's message into a Band room with that agent's key;
 * "local" keeps them only in REWIND's timeline (used when Band keys are not configured, or as the
 * documented fallback if Band is down). Either way the record of truth is REWIND's incident events.
 */
export interface WarRoom {
  readonly mode: "band" | "local";
  open(incidentId: string, title: string): Promise<string | undefined>;
  post(roomId: string | undefined, from: AgentName, text: string, mention: Participant[]): Promise<void>;
  /** Poll the room for the engineer's approve/reject replies. Returns a stop function. */
  watch(roomId: string, onMessage: (m: InboundDecision) => void): () => void;
}

export const WAR_ROOM = Symbol("WAR_ROOM");

export class LocalWarRoom implements WarRoom {
  readonly mode = "local" as const;
  async open(): Promise<string | undefined> {
    return undefined;
  }
  async post(): Promise<void> {}
  watch(): () => void {
    return () => undefined;
  }
}

/** Parse "approve INC-3-p1", "reject: wrong service", "@resolution approve" and similar. */
export function parseDecision(text: string): { decision: "approve" | "reject"; proposalId?: string; reason?: string } | null {
  const t = text.trim();
  const m = /\b(approve|approved|lgtm|reject|rejected|deny)\b/i.exec(t);
  if (!m) return null;
  const word = m[1]!.toLowerCase();
  const decision = word.startsWith("rej") || word === "deny" ? "reject" : "approve";
  const id = /\b([a-z0-9-]+-p\d+)\b/i.exec(t)?.[1];
  const reason = t.slice(m.index + m[0].length).replace(/^[\s:,-]+/, "").replace(id ?? "\u0000", "").trim();
  return { decision, proposalId: id, reason: reason || undefined };
}
