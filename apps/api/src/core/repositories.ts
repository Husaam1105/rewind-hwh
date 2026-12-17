import type { ExperimentRun, Incident, IncidentEvent } from "@rewind/contracts";

/** Where incidents, their append-only events and experiment runs live (record of truth). */
export interface Store {
  readonly kind: "memory" | "firestore";
  saveIncident(i: Incident): Promise<void>;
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
