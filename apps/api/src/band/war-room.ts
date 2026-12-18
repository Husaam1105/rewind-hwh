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

export type ParsedDecision = { decision: "approve" | "reject"; proposalId: string; reason?: string } | { decision: "unclear" };

const HEDGE = /\b(not|never|cannot|should|shall|could|would|wait|hold|before|if|unless|until|did|why|who)\b|n['’]?t\b/i;
const CONDITION = /\b(if|unless|until|after|once|when|but|not)\b|\?/i;

/**
 * Parse "approve INC-3-p1" or "@resolution reject INC-3-p1: wrong service". The proposal id is required,
 * right after the word: a bare "approve" could land on a newer proposal than the one the engineer read.
 * Anything that mentions a decision without that form ("don't approve ...", "approve if ...") is "unclear".
 */
export function parseDecision(text: string): ParsedDecision | null {
  const t = text.trim();
  if (!/\b(approved?|lgtm|reject(ed)?|deny)\b/i.test(t)) return null;
  const m = /\b(approve|reject|deny)[\s:,]+(?:proposal\s+)?([a-z0-9-]+-p\d+)\b/i.exec(t);
  if (!m || HEDGE.test(t.slice(0, m.index))) return { decision: "unclear" };
  const decision = m[1]!.toLowerCase() === "approve" ? "approve" : "reject";
  const rest = t.slice(m.index + m[0].length).replace(/^[\s:,.-]+/, "").trim();
  if (decision === "approve" && CONDITION.test(rest)) return { decision: "unclear" };
  return { decision, proposalId: m[2]!, reason: rest || undefined };
}
