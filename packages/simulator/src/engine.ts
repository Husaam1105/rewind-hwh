import type { ProposedAction, ServiceState, SystemSnapshot } from "@rewind/contracts";
import { createRng, requestId } from "./rng";
import type { Fault, LogLine, MetricPoint, Scenario } from "./types";

export interface ActionResult {
  applied: boolean;
  resolvedFaults: string[];
  /** The faults this action cleared: the only basis for calling it a fix. */
  cleared: Fault[];
  /** The fix as the system needed it (without any extra parameters the caller sent). */
  effective?: ProposedAction;
  note: string;
}

/**
 * One running scenario on a virtual clock. Deterministic for a given seed:
 * the same seed and the same actions always produce the same signals.
 */
export class Simulation {
  private minute = 0;
  private active: Fault[];
  private stateVersion = 0;
  private readonly startedAt: Date;

  constructor(
    readonly scenario: Scenario,
    readonly seed: number,
    startedAt = new Date("2026-12-17T09:00:00Z"),
  ) {
    this.active = [...scenario.faults];
    this.startedAt = startedAt;
  }

  get now(): number {
    return this.minute;
  }

  advance(minutes = 1): void {
    this.minute += minutes;
  }

  /** Inject an extra fault from the fault list (judge-chosen faults). */
  inject(fault: Fault): void {
    this.active.push(fault);
    this.stateVersion++;
  }

  activeFaults(): readonly Fault[] {
    return this.active;
  }

  private rngAt(minute: number, salt: number): () => number {
    return createRng(this.seed * 100_003 + minute * 101 + salt);
  }

  metrics(minute = this.minute): MetricPoint[] {
    return this.scenario.topology.services.map((s, i) => {
      const rng = this.rngAt(minute, i);
      const faults = this.active.filter((f) => f.service === s.name);
      const err = faults.reduce((e, f) => e + f.errorRateDelta, s.baseErrorRate);
      const mult = faults.reduce((m, f) => m * f.latencyMultiplier, 1);
      const jitter = 0.9 + rng() * 0.2;
      return {
        minute,
        service: s.name,
        errorRate: Math.min(1, err * jitter),
        p99Ms: Math.round(s.baseLatencyMs * 3 * mult * jitter),
        rps: Math.round(200 + rng() * 40),
      };
    });
  }

  logs(minute = this.minute, perFault = 3): LogLine[] {
    const lines: LogLine[] = [];
    this.active.forEach((f, fi) => {
      const rng = this.rngAt(minute, 1000 + fi);
      for (let k = 0; k < perFault; k++) {
        const tpl = f.logTemplates[k % f.logTemplates.length] ?? "error";
        lines.push({ minute, service: f.service, level: "ERROR", message: tpl.replace("{rid}", requestId(rng)) });
      }
    });
    return lines;
  }

  snapshot(): SystemSnapshot {
    const services: ServiceState[] = this.scenario.topology.services.map((s) => {
      const faults = this.active.filter((f) => f.service === s.name);
      const worst = faults.some((f) => f.health === "down") ? "down" : faults.length ? "degraded" : "healthy";
      return {
        name: s.name,
        version: s.version,
        configHash: s.configHash,
        health: worst,
        conditions: faults.map((f) => f.condition),
      };
    });
    return {
      architectureRevision: this.scenario.topology.architectureRevision,
      services,
      observedSymptoms: [...new Set(this.active.flatMap((f) => f.symptoms))],
      takenAt: new Date(this.startedAt.getTime() + this.minute * 60_000).toISOString(),
      stateVersion: this.stateVersion,
    };
  }

  /** Apply an allowlisted action. Only a fault's real fix clears it. */
  apply(action: ProposedAction): ActionResult {
    this.stateVersion++;
    if (action.target && !this.scenario.topology.services.some((s) => s.name === action.target)) {
      return { applied: false, resolvedFaults: [], cleared: [], note: `${action.target} does not exist in ${this.scenario.topology.architectureRevision}` };
    }
    if (action.action === "none") return { applied: false, resolvedFaults: [], cleared: [], note: "no action" };
    const matches = (fix: Scenario["fix"]) =>
      action.action === fix.action &&
      action.target === fix.target &&
      Object.entries(fix.parameters).every(([k, v]) => action.parameters?.[k] === v);
    const cleared = this.active.filter((f) =>
      f.fix ? matches(f.fix) : f.service === this.scenario.trueCause.service && matches(this.scenario.fix),
    );
    if (cleared.length === 0) {
      return { applied: true, resolvedFaults: [], cleared: [], note: `${action.action} on ${action.target ?? "-"} did not address the cause` };
    }
    this.active = this.active.filter((f) => !cleared.includes(f));
    return {
      applied: true,
      resolvedFaults: cleared.map((f) => f.id),
      cleared,
      effective: { ...(cleared[0]!.fix ?? this.scenario.fix) },
      note: this.active.length ? `fault cleared; ${this.active.length} other fault(s) still active` : "fault cleared",
    };
  }

  /**
   * Verification: every service's error rate is under the scenario threshold, and its p99 is
   * under the threshold or within 1.5x of its own healthy baseline (some services are slow by design).
   */
  verify(minute = this.minute): { recovered: boolean; worst: MetricPoint | undefined } {
    const pts = this.metrics(minute);
    const worst = [...pts].sort((a, b) => b.errorRate - a.errorRate)[0];
    const { maxErrorRate, maxP99Ms } = this.scenario.recovery;
    const baseline = new Map(this.scenario.topology.services.map((s) => [s.name, s.baseLatencyMs * 3 * 1.1]));
    const recovered = pts.every(
      (p) => p.errorRate <= maxErrorRate && p.p99Ms <= Math.max(maxP99Ms, (baseline.get(p.service) ?? 0) * 1.5),
    );
    return { recovered, worst };
  }
}
