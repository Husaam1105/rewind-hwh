import type { ExperimentRun, Incident, IncidentEvent, MemoryAssessment, MemoryRecord, SystemSnapshot } from "@rewind/contracts";

export const API = (process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000").replace(/\/$/, "");

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API}/api${path}`, {
      method,
      cache: "no-store",
      headers: body === undefined ? undefined : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, `API not reachable at ${API}. Start it with: pnpm --filter @rewind/api dev`);
  }
  const text = await res.text();
  const json = text ? (JSON.parse(text) as unknown) : null;
  if (!res.ok) {
    const m = (json as { message?: string | string[] } | null)?.message;
    throw new ApiError(res.status, Array.isArray(m) ? m.join("; ") : (m ?? res.statusText));
  }
  return json as T;
}

export const get = <T,>(path: string) => call<T>("GET", path);
export const post = <T,>(path: string, body: unknown = {}) => call<T>("POST", path, body);

export interface Health {
  ok: boolean;
  memory: string;
  warRoom: string;
  diagnoser: string;
  store: string;
}

export interface ScenarioInfo {
  id: string;
  title: string;
  architectureRevision: string;
  services: string[];
  fix: { action: string; target?: string; parameters?: Record<string, unknown> };
  seedMemories: { documentId: string; provenance: string; expectedVerdict: string }[];
}

export interface FaultInfo {
  id: string;
  service: string;
  condition: string;
  symptoms: string[];
}

export interface SequenceStepInfo {
  index: number;
  week: number;
  scenarioId: string;
  title: string;
  architectureRevision: string;
  note: string;
  planted: string[];
}

export interface Signals {
  snapshot: SystemSnapshot | null;
  metrics: { service: string; errorRate: number; p99Ms: number; rps: number; minute: number }[];
  logs: { service: string; level: string; message: string; minute?: number }[];
  minute: number;
}

export interface MemoryRow {
  memory: MemoryRecord & { status?: string; corrects?: string };
  assessment: MemoryAssessment;
}

export type { ExperimentRun, Incident, IncidentEvent, MemoryAssessment, MemoryRecord };
