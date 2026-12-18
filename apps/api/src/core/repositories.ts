import { ConflictException } from "@nestjs/common";
import type { ExperimentRun, Incident, IncidentEvent } from "@rewind/contracts";

/** Where incidents, their append-only events and experiment runs live (record of truth). */
export class StaleIncidentError extends ConflictException {
  constructor(id: string) {
    super(`incident ${id} changed while this step was running; nothing was overwritten`);
  }
}

/** True when the stored incident is still the version the caller read. */
export function sameVersion(stored: Incident | undefined, read: Incident): boolean {
  return stored?.status === read.status && stored.updatedAt === read.updatedAt;
}

export interface Store {
  readonly kind: "memory" | "firestore";
  saveIncident(i: Incident): Promise<void>;
  /** Replace `from` with `next` only if nobody changed it since it was read; otherwise StaleIncidentError. */
  updateIncident(from: Incident, next: Incident): Promise<void>;
  getIncident(id: string): Promise<Incident | undefined>;
  listIncidents(): Promise<Incident[]>;
  appendEvent(e: IncidentEvent): Promise<void>;
  listEvents(incidentId: string): Promise<IncidentEvent[]>;
  saveRun(r: ExperimentRun): Promise<void>;
  listRuns(): Promise<ExperimentRun[]>;
  getRun(id: string): Promise<ExperimentRun | undefined>;
  audit(entry: { at: string; actor: string; action: string; target: string; detail?: string }): Promise<void>;
}

export const STORE = Symbol("STORE");

export class InMemoryStore implements Store {
  readonly kind = "memory" as const;
  private incidents = new Map<string, Incident>();
  private events = new Map<string, IncidentEvent[]>();
  private runs = new Map<string, ExperimentRun>();
  readonly auditLog: { at: string; actor: string; action: string; target: string; detail?: string }[] = [];

  async saveIncident(i: Incident) {
    this.incidents.set(i.incidentId, structuredClone(i));
  }
  async updateIncident(from: Incident, next: Incident) {
    if (!sameVersion(this.incidents.get(from.incidentId), from)) throw new StaleIncidentError(from.incidentId);
    this.incidents.set(next.incidentId, structuredClone(next));
  }
  async getIncident(id: string) {
    const i = this.incidents.get(id);
    return i ? structuredClone(i) : undefined;
  }
  async listIncidents() {
    return [...this.incidents.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map((i) => structuredClone(i));
  }
  async appendEvent(e: IncidentEvent) {
    const list = this.events.get(e.incidentId) ?? [];
    list.push(e);
    this.events.set(e.incidentId, list);
  }
  async listEvents(incidentId: string) {
    return [...(this.events.get(incidentId) ?? [])];
  }
  async saveRun(r: ExperimentRun) {
    this.runs.set(r.runId, r);
  }
  async listRuns() {
    return [...this.runs.values()].sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  }
  async getRun(id: string) {
    return this.runs.get(id);
  }
  async audit(entry: { at: string; actor: string; action: string; target: string; detail?: string }) {
    this.auditLog.push(entry);
  }
}
