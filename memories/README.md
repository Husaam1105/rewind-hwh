# Postmortem memory set (Developer 4)

Lessons from 15–25 **real, public** incident reports, each paraphrased in one or two sentences and mapped onto one simulator service. These are retained in Hindsight with provenance `postmortem` and kind `postmortem_lesson`.

Rules:
- Paraphrase; never copy whole documents. Keep the source URL in `sourceUrl`.
- Use only reports you have opened and read. Record the URL you actually visited.
- Map each lesson to a simulator service, version, architecture revision, symptoms, claimed cause and (if any) action, so the gates can assess it.
- Include a few that should become stale after arch-rev-4 (they mention `payment-worker`) and one whose conclusion was later corrected (add the correction as kind `correction`).

Suggested format (one JSON file per lesson, e.g. `pm-<source>-<n>.json`) matching `SeedMemory` in `packages/simulator/src/types.ts`, without `expectedVerdict` unless it is used in a test.
