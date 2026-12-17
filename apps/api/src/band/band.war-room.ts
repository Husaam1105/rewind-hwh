import { Logger } from "@nestjs/common";
import { BandClient } from "@band-ai/rest-client";
import type { AgentName } from "@rewind/contracts";
import type { InboundDecision, Participant, WarRoom } from "./war-room";

export interface BandAgentCredentials {
  agentId: string;
  apiKey: string;
}

export interface BandConfig {
  baseUrl?: string;
  /** commander is required; others fall back to posting through the commander with a name prefix. */
  agents: Partial<Record<AgentName, BandAgentCredentials>> & { commander: BandAgentCredentials };
  /** Band user id of the on-call engineer (added to every room and mentioned for approvals). */
  engineerId: string;
  pollMs?: number;
}

const DISPLAY: Record<AgentName, string> = {
  commander: "Incident Commander",
  investigator: "Memory Investigator",
  diagnosis: "Diagnosis",
  resolution: "Resolution",
};

/** Read Band settings from the environment; null when Band is not configured. */
export function bandConfigFromEnv(env: NodeJS.ProcessEnv = process.env): BandConfig | null {
  const cred = (name: string): BandAgentCredentials | undefined => {
    const agentId = env[`BAND_${name}_AGENT_ID`];
    const apiKey = env[`BAND_${name}_API_KEY`];
    return agentId && apiKey ? { agentId, apiKey } : undefined;
  };
  const commander = cred("COMMANDER");
  if (!commander || !env.BAND_ENGINEER_ID) return null;
  return {
    baseUrl: env.BAND_BASE_URL || undefined,
    engineerId: env.BAND_ENGINEER_ID,
    agents: {
      commander,
      investigator: cred("INVESTIGATOR"),
      diagnosis: cred("DIAGNOSIS"),
      resolution: cred("RESOLUTION"),
    },
    pollMs: Number(env.BAND_POLL_MS ?? 4000),
  };
}

/**
 * Band war room over Band's REST API (@band-ai/rest-client, agent endpoints under /api/v1/agent).
 * Each agent posts with its own key, so the room shows four distinct participants. Every message
 * mentions at least one participant, as Band requires. Approvals are read by polling the room for
 * pending messages that mention the Resolution agent (or the commander when Resolution has no key).
 */
export class BandWarRoom implements WarRoom {
  readonly mode = "band" as const;
  private readonly log = new Logger("BandWarRoom");
  private readonly clients = new Map<AgentName, BandClient>();

  constructor(private readonly cfg: BandConfig) {
    for (const [name, c] of Object.entries(cfg.agents) as [AgentName, BandAgentCredentials | undefined][]) {
      if (!c) continue;
      this.clients.set(name, new BandClient({ apiKey: c.apiKey, ...(cfg.baseUrl ? { environment: cfg.baseUrl as never } : {}) }));
    }
  }

  private client(agent: AgentName): { client: BandClient; prefix: string } {
    const own = this.clients.get(agent);
    if (own) return { client: own, prefix: "" };
    return { client: this.clients.get("commander")!, prefix: `[${DISPLAY[agent]}] ` };
  }

  private idFor(p: Participant): string | undefined {
    return p === "engineer" ? this.cfg.engineerId : this.cfg.agents[p]?.agentId;
  }

  async open(incidentId: string, title: string): Promise<string | undefined> {
    const commander = this.clients.get("commander")!;
    const res = await commander.agentApiChats.createAgentChat({ chat: { title: `${incidentId} — ${title}`.slice(0, 120) } });
    const roomId = res.data.id;
    const others = [
      ...(["investigator", "diagnosis", "resolution"] as AgentName[]).map((a) => this.cfg.agents[a]?.agentId).filter((x): x is string => Boolean(x)),
      this.cfg.engineerId,
    ];
    for (const id of others) {
      try {
        await commander.agentApiParticipants.addAgentChatParticipant(roomId, { participant: { participant_id: id, role: "member" } });
      } catch (err) {
        this.log.warn(`could not add ${id} to ${roomId}: ${(err as Error).message}`);
      }
    }
    return roomId;
  }

  async post(roomId: string | undefined, from: AgentName, text: string, mention: Participant[]): Promise<void> {
    if (!roomId) return;
    const { client, prefix } = this.client(from);
    const ids = [...new Set(mention.map((m) => this.idFor(m) ?? this.cfg.engineerId))];
    try {
      await client.agentApiMessages.createAgentChatMessage(roomId, {
        message: { content: `${prefix}${text}`.slice(0, 3900), mentions: ids.map((id) => ({ id })) },
      });
    } catch (err) {
      // Band is a view of the incident, not its record: never fail the incident because a post failed.
      this.log.warn(`post to ${roomId} failed: ${(err as Error).message}`);
    }
  }

  watch(roomId: string, onMessage: (m: InboundDecision) => void): () => void {
    const reader = this.clients.get("resolution") ?? this.clients.get("commander")!;
    let stopped = false;
    const tick = async () => {
      if (stopped) return;
      try {
        const res = await reader.agentApiMessages.listAgentMessages(roomId, { status: "pending", limit: 20 });
        for (const m of res.data) {
          if (m.sender_id !== this.cfg.engineerId) continue;
          await reader.agentApiMessages.markAgentMessageProcessing(roomId, m.id).catch(() => undefined);
          onMessage({ text: m.content, sender: m.sender_name ?? m.sender_id, messageId: m.id });
          await reader.agentApiMessages.markAgentMessageProcessed(roomId, m.id).catch(() => undefined);
        }
      } catch (err) {
        this.log.debug(`poll ${roomId}: ${(err as Error).message}`);
      }
      if (!stopped) timer = setTimeout(tick, this.cfg.pollMs ?? 4000);
    };
    let timer = setTimeout(tick, this.cfg.pollMs ?? 4000);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }
}
