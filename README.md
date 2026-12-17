# REWIND

**Hindsight remembers how your systems failed. REWIND decides whether each memory is still safe to act on — and gets better at it with every incident.**

Incident command for on-call engineers, built for Hack with Hyderabad 4.0 (3 days, 4 developers). Four agents investigate in a Band war room; every recalled memory passes reliability gates (provenance, integrity, content, status, target, contradiction) and an applicability score before it may influence an action; a human approves; verified outcomes are retained in Hindsight.

The spec is `REWIND_Blueprint_v2.docx` (in the parent folder). REWIND is built from scratch: no FTMAS code, packages, schemas or configuration. `pnpm check:independence` enforces this in CI.

## Status

| Part | State |
|---|---|
| `packages/contracts` | Done: Zod schemas (memory, verdicts, diagnosis, handoff, proposal, approval, incident state machine) |
| `packages/reliability` | Done and tested: gates, score, verdicts, ablation switch |
| `packages/simulator` | Done and tested: two architecture revisions, scenarios 1, 2, 4, 5, deterministic signals, fix/verify |
| `apps/api` | Skeleton: health, simulator preview with live verdicts, memory port + in-memory fake |
| `apps/web` | Skeleton: starter page showing live signals and the three hero verdicts |
| Hindsight adapter, Band war room, LangGraph agents, learning sequence | Not started (see "Who does what") |

## Quick start

```bash
pnpm install
pnpm build:packages        # contracts, reliability, simulator -> dist/
pnpm test                  # 23 tests across reliability, simulator and api
pnpm dev:api               # http://localhost:4000/api/health
pnpm dev:web               # http://localhost:3000 (needs the API running)
pnpm run ci                # independence check + build + typecheck + tests
```

Copy `.env.example` to `.env` and fill in keys when you have them. Band agent credentials go in `apps/api/agent_config.yaml` (git-ignored).

Useful endpoint while building the UI: `GET /api/sim/scenarios/s1-deployment-regression/preview` returns the live snapshot, log lines and the verdict for each seed memory (trusted rollback, stale payment-worker runbook, quarantined Redis chat note).

## Repository layout

```
apps/web            Next.js UI (incident detail, Memory Explorer, learning chart, simulator)
apps/api            NestJS API: incidents, memory, simulator, band, evaluation modules
packages/contracts  Zod schemas and types — imports nothing internal
packages/reliability gates + score + verdicts — pure TS, imports contracts only
packages/simulator  services, scenarios, clock, faults — imports contracts only
memories/           lessons from real public postmortems (paraphrased, with source URLs)
experiments/        learning-sequence runs and results
docs/               decisions and demo script
```

Import rules: `web` imports `contracts` only; `api` imports all packages; packages never import apps.

## Who does what (blueprint section 28)

- **Developer 1 — Platform and Band:** `apps/api` incidents module, Firestore, SSE stream, Band war room (`@band-ai/sdk`, REST bridge fallback), approval bound to proposal hash + state version, deployment.
- **Developer 2 — Memory and reliability:** `HindsightMemoryStore` implementing `apps/api/src/memory/memory.port.ts`, outbox, invalidate; tune weights on held-out scenarios; gate ablation table.
- **Developer 3 — Simulator and agents:** scenario 4 polish, fault injector endpoints, LangGraph.js investigate/execute graphs, prompts, diagnosis validation (code overwrites confidence and risk).
- **Developer 4 — Experience, evidence and story:** incident detail, Memory Explorer, learning chart; `memories/` postmortem set; learning-sequence runner; README "How Hindsight is used"; demo, video and content.

## Hour-0 checklist (do these first; record answers in `docs/decisions/`)

- [ ] Hindsight Cloud account + promo credits; confirm base URL; one `retain` → `recall` → `reflect` round trip with the TypeScript client (`@vectorize-io/hindsight-client`).
- [ ] Hindsight: how to invalidate/delete one document; do tags filter recall; does re-retaining a `document_id` replace it; does the retain timestamp affect temporal recall.
- [ ] Band Desktop installed; quickstart agent runs; pin the `@band-ai/sdk` version that works; two custom agents and a human in one room; note any `limit_reached` errors on the Free plan.
- [ ] Groq key; structured output works on `openai/gpt-oss-120b` and `openai/gpt-oss-20b`; note rate limits (paid tier is cheap and avoids them for the learning-sequence runs).
- [ ] Firebase project + Firestore (emulator for tests).

## Decisions taken while scaffolding (please confirm)

1. **Failed-fix cap (new):** the blueprint's formula gives history only 15% weight, so a fix that failed 4 of 4 times still scored ~0.87 ("trusted"). `packages/reliability/src/score.ts` adds `FAILED_FIX_CAP`: if the history score H < 0.35, the final score is capped at 0.74 (at most "supporting").
2. **Content gate (new):** injected instructions inside memory text ("ignore previous rules…", "scale X to 0") quarantine the memory. The blueprint listed this behaviour; it is implemented as a sixth gate.
3. **TypeScript 6.0, not 7:** pnpm's latest is TypeScript 7 (the native compiler), but the Nest CLI and Next.js type checking rely on the JavaScript compiler API. Pinned `typescript@~6.0.3`; module settings use `NodeNext`, which works in both.
4. **Unverified notes:** an `informal_note` is never `trusted`, however well it matches; it is at most `supporting`.
5. **Keyed integrity tags:** `storedHash` is an HMAC-SHA256 under `REWIND_INTEGRITY_KEY` (API only), so a memory written with a recomputed tag is still caught. Trust counters (successes/failures) must come from REWIND's own store by `documentId`, never from recalled memory text.
6. **Gate failures:** integrity, content, status and contradiction failures quarantine; provenance (unknown source) and target (component gone) failures demote to context only.

## How Hindsight is used

(Developer 4 writes this for the submission: banks, document IDs, what is retained and when, recall queries, reflect and mental models in the Memory Explorer, and why actions never come from reflect.)
