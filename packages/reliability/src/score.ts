import type { Provenance, ScoreParts } from "@rewind/contracts";

/** Starting weights from the blueprint. Tune only on held-out scenarios, never the hero demos. */
export const WEIGHTS = { E: 0.35, C: 0.35, H: 0.15, P: 0.1, F: 0.05 } as const;
export const COMPATIBILITY_CAP = { below: 0.5, cap: 0.4 } as const;
/**
 * Addition to the v1/v2 formula (team decision pending): history carries only 15% of the
 * weight, so a fix that failed 4 times out of 4 would still score ~0.87 and be "trusted".
 * A memory whose history score is below 0.35 can therefore be at most "supporting".
 */
export const FAILED_FIX_CAP = { belowH: 0.35, cap: 0.74 } as const;
export const HALF_LIFE_DAYS = 180;

export const PROVENANCE_WEIGHT: Record<Provenance, number> = {
  verified_outcome: 1.0,
  postmortem: 0.8,
  informal_note: 0.4,
  unknown: 0,
};

export interface ScoreInputs {
  /** E: share of the memory's symptoms seen now, 0..1 */
  symptomMatch: number;
  /** Compatibility components, each 0 or 1 (or partial) */
  architectureMatch: number;
  versionMatch: number;
  configMatch: number;
  successes: number;
  failures: number;
  provenance: Provenance;
  ageDays: number;
}

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const round = (x: number) => Math.round(x * 10000) / 10000;

export function compatibility(a: number, v: number, c: number): number {
  return clamp01(0.5 * a + 0.3 * v + 0.2 * c);
}

export function historyScore(successes: number, failures: number): number {
  return (successes + 1) / (successes + failures + 2);
}

export function freshness(ageDays: number): number {
  return Math.pow(0.5, Math.max(0, ageDays) / HALF_LIFE_DAYS);
}

/**
 * score = 0.35 E + 0.35 C + 0.15 H + 0.10 P + 0.05 F
 * if C < 0.5: score = min(score, 0.40)
 */
export function applicabilityScore(i: ScoreInputs): ScoreParts {
  const E = clamp01(i.symptomMatch);
  const C = compatibility(i.architectureMatch, i.versionMatch, i.configMatch);
  const H = historyScore(i.successes, i.failures);
  const P = PROVENANCE_WEIGHT[i.provenance];
  const F = freshness(i.ageDays);
  const raw = WEIGHTS.E * E + WEIGHTS.C * C + WEIGHTS.H * H + WEIGHTS.P * P + WEIGHTS.F * F;
  let final = raw;
  let capped = false;
  if (C < COMPATIBILITY_CAP.below && final > COMPATIBILITY_CAP.cap) {
    final = COMPATIBILITY_CAP.cap;
    capped = true;
  }
  if (H < FAILED_FIX_CAP.belowH && final > FAILED_FIX_CAP.cap) {
    final = FAILED_FIX_CAP.cap;
    capped = true;
  }
  return { E: round(E), C: round(C), H: round(H), P, F: round(F), raw: round(raw), capped, final: round(final) };
}

export const THRESHOLDS = { trusted: 0.75, supporting: 0.45 } as const;
