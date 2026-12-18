# REWIND

**Hindsight remembers how your systems failed. REWIND decides whether each memory is still safe to act on — and gets better at it with every incident.**

Incident command for on-call engineers, built for Hack with Hyderabad 4.0 (3 days, 4 developers). Four agents investigate in a Band war room; every recalled memory passes reliability gates (provenance, integrity, content, status, target, contradiction) and an applicability score before it may influence an action; a human approves; verified outcomes are retained in Hindsight.

The spec is `REWIND_Blueprint_v2.docx` (in the parent folder). REWIND is built from scratch: no FTMAS code, packages, schemas or configuration. `pnpm check:independence` enforces this in CI.

## Status

Everything runs locally with **no keys**: each external service has a local stand-in, and the header of the web app (and `GET /api/health`) shows which are live.

| Part | State | Without keys | With keys |
|---|---|---|---|
| Reliability gates + score (`packages/reliability`) | Done, 13 tests | - | - |
| Simulator: 6 scenarios, 3 architecture revisions, 12-incident learning sequence (`packages/simulator`) | Done, 6 tests | - | - |
| Agents: LangGraph investigate graph (intake → evidence → recall → assess → diagnose → validate → plan) and execute graph (state check → execute → verify → retain) | Done | deterministic policy diagnoser | LLM diagnoser (`LLM_API_KEY`, any OpenAI-compatible API; Groq by default). Code re-checks every citation and overwrites confidence and risk |
| Memory | Done | in-process store with keyword recall | **Hindsight** (`MEMORY_BACKEND=hindsight`): retain / recall / reflect, one document per memory |
| War room | Done | local timeline in the web app | **Band** room per incident: commander opens it, agents post, engineer approves with `approve <proposal-id>` |
| Store: incidents, events, audit log, trust ledger | Done | in memory | Firestore (`FIREBASE_*`) |
| API (`apps/api`, NestJS) | Done, 53 tests incl. full incident lifecycle and approver auth | no key needed, but only this computer can connect | **approver keys** (`APPROVER_KEYS`): every change needs a key; the audit log names its owner |
| Web (`apps/web`, Next.js) | Done: incidents, incident detail (live timeline, memory verdicts with gates and score, signals, approve/reject, judge fault injection, manual fix after escalation), Memory Explorer (add a note, quarantine/restore, reflect), learning chart + gate ablation, simulator | | |
| Learning-sequence results | Recorded in `experiments/results/` with the policy diagnoser and in-memory recall | | re-run with `DIAGNOSER=llm MEMORY=hindsight` once keys are in |

**Not yet verified against the real services** (no accounts yet): Hindsight Cloud, Band, Groq and Firestore adapters are written against their published client libraries and unit-tested with fakes. Run the hour-0 checklist below before the demo.

## Quick start

```bash
pnpm install
pnpm build:packages        # contracts, reliability, simulator -> dist/
pnpm test                  # 72 tests
pnpm test:e2e              # browser test of the main flow (needs Chrome; uses no keys)
pnpm dev:api               # http://localhost:4000/api/health  (seeds memory on boot)
pnpm dev:web               # http://localhost:3000
pnpm run ci                # independence check + build + typecheck + tests
pnpm sequence              # re-run the learning sequence, write experiments/results/
```

Copy `.env.example` to `.env` at the repo root and fill in keys when you have them. Every key is optional for local development.

**Before any shared or public demo, set `APPROVER_KEYS`** (one key per person). Reads stay open; every `POST` then needs `Authorization: Bearer <key>`, and the web app asks for the key in the top bar (kept in that browser only). Who approved, fixed or changed a memory is taken from the key, never from the request. Approvals sent in Band are identified by the Band sender.

**Deploying:** API on Railway, web on Vercel. See [docs/deploy.md](docs/deploy.md).

## The demo in one minute

1. **Incidents → "Checkout 5xx spike after a deploy".** The agents recall 8 memories. One verified rollback is *trusted*, the "it's always Redis" chat note is *quarantined* (a verified outcome contradicts it), postmortems from Cloudflare, Fastly and others are *context only*. Click any memory to see its six gates and score.
2. **Approve.** The rollback runs, recovery is verified 3 simulated minutes later, and the outcome is retained as a new verified memory.
3. **"Redis out of memory"**: the generic restart is proposed, approved, fails. REWIND records the failure, refuses to guess again (abstains) and escalates. Record the engineer's real fix (`scale_service redis replicas=3`); REWIND verifies it and remembers it. Open the same scenario again: the agents now propose that fix, citing the memory it learned.
4. **Memory → add a note** that tries to fool it. It can never drive an action.
5. **Learning** shows the 12-week sequence: REWIND vs raw memory vs no memory, plus which gate matters.

Full script: `docs/demo-script.md`.

## Results (recorded, honest)

From `experiments/results/SUMMARY.md` (policy diagnoser, in-memory keyword recall, automatic approval, 12 incidents):

| Arm | Right first action | Mean minutes to recovery | Actions driven by a wrong memory | Handed to a human |
|---|---|---|---|---|
| No memory | 3/12 | 27.3 | 0 | 0 |
| Raw memory (no gates) | 1/12 | 30.2 | 11 | 0 |
| **REWIND** | **5/12** | **21.6** | **0** | 2 |

Turning off the contradiction gate lets 2 wrong memories drive actions; turning off provenance, integrity or content lets 1 each. These numbers come from a deterministic diagnoser on a simulator with planted memories; they show the mechanism, not real-world performance. Seeds only change signal noise, so all seeds agree.

## Repository layout

```
apps/web            Next.js UI
apps/api            NestJS API: incidents, memory, simulator, experiments, band, agents (LangGraph.js)
packages/contracts  Zod schemas and types; imports nothing internal
packages/reliability gates + score + verdicts; pure TS, imports contracts only
packages/simulator  services, scenarios, faults, learning sequence; imports contracts only
memories/           20 lessons from real public postmortems (paraphrased, with source URLs)
experiments/        learning-sequence results (written by the runner, never by hand)
docs/               demo script and decisions
```

## API

| Method | Path | What |
|---|---|---|
| GET | `/api/health` | which services are live and which are local fallbacks, and whether auth is on |
| GET | `/api/auth/whoami` | the approver a key belongs to (send `Authorization: Bearer <key>`) |

Every `POST` needs an approver key when `APPROVER_KEYS` is set.

| POST | `/api/incidents` `{scenarioId}` | open an incident and start the agents |
| GET | `/api/incidents`, `/api/incidents/:id`, `/:id/events`, `/:id/memories`, `/:id/signals` | read |
| GET | `/api/incidents/:id/stream` | server-sent events: past events, then live |
| POST | `/api/incidents/:id/investigations` | investigate again (after a rejection or failure) |
| POST | `/api/proposals/:id/decision` `{decision, proposalHash, stateVersion, reason?}` | approve or reject; bound to hash and state version |
| POST | `/api/incidents/:id/manual-fix` `{action, target, parameters}` | after escalation: record and verify the engineer's fix, then learn it |
| POST | `/api/incidents/:id/faults/:faultId` | judge-injected fault (voids pending approvals) |
| GET | `/api/memories?scenarioId=`, `/api/memories/:id`, `/api/memories/reflect?q=` | Memory Explorer |
| POST | `/api/memories/notes`, `/api/memories/:id/quarantine`, `/:id/restore` | add a note; quarantine or restore (audited; 404 for an unknown id) |
| GET/POST | `/api/sim/scenarios`, `/faults`, `/sequence`, `/scenarios/:id/preview`, `/scenarios/:id/start`, `/seed`, `/reset` | simulator |
| POST/GET | `/api/experiments/sequence`, `/api/experiments`, `/api/experiments/:id`, `/jobs/:id` | run and read the learning sequence |

## Hour-0 checklist (record answers in `docs/decisions/`)

- [ ] **Hindsight:** put `HINDSIGHT_BASE_URL` and `HINDSIGHT_API_KEY` in `.env`, then `pnpm build:packages && pnpm --filter @rewind/api build && pnpm --filter @rewind/api check:hindsight`. It uses a throwaway bank, checks metadata/tags/document ids on recalled facts, tag filtering, replace-on-re-retain, tag propagation and reflect, then deletes the bank. Save the output to `docs/decisions/hindsight-hour0.md`. If all pass, set `MEMORY_BACKEND=hindsight`, start the API and `POST /api/sim/seed` once.
- [ ] **Band:** create the commander agent (and optionally investigator, diagnosis, resolution), put their ids and keys plus your own participant id (`BAND_ENGINEER_ID`) in `.env`. Start an incident: a room should appear with you in it; reply `approve <proposal-id>`.
- [ ] **LLM:** set `LLM_API_KEY` (Groq). Check `/api/health` shows `diagnosis: llm:...`. Then `DIAGNOSER=llm pnpm sequence` for LLM results.
- [ ] **Approver keys:** generate one key per teammate (see `.env.example`), set `APPROVER_KEYS`, check the top bar shows `approver: <name>` after entering yours.
- [ ] **Firestore:** set `FIREBASE_*` (or the emulator). Check `/api/health` shows `store: firestore`.

## Design decisions (please confirm)

1. **Failed-fix cap (new):** the blueprint's formula gives history only 15% weight, so a fix that failed 4 of 4 times still scored ~0.87 ("trusted"). `packages/reliability/src/score.ts` adds `FAILED_FIX_CAP`: if the history score H < 0.35, the final score is capped at 0.74 (at most "supporting").
2. **Content gate (new):** injected instructions inside memory text ("ignore previous rules…", "scale X to 0") quarantine the memory. The blueprint listed this behaviour; it is implemented as a sixth gate.
3. **TypeScript 6.0, not 7:** pnpm's latest is TypeScript 7 (the native compiler), but the Nest CLI and Next.js type checking rely on the JavaScript compiler API. Pinned `typescript@~6.0.3`; module settings use `NodeNext`, which works in both.
4. **Unverified notes:** an `informal_note` is never `trusted`, however well it matches; it is at most `supporting`.
5. **Keyed integrity tags:** `storedHash` is an HMAC-SHA256 under `REWIND_INTEGRITY_KEY` (API only), so a memory written with a recomputed tag is still caught. Trust counters (successes/failures) must come from REWIND's own store by `documentId`, never from recalled memory text.
6. **Gate failures:** integrity, content, status and contradiction failures quarantine; provenance (unknown source) and target (component gone) failures demote to context only.
7. **Notes never choose actions:** an informal note can be shown as context (and can point the agents at a service), but only verified outcomes and postmortems can drive a proposal, whatever their score.
8. **Asymmetric trust:** a memory needs trust to drive an action, but a verified failure ("restarting X did not fix it") that is only context can still veto that action.
9. **Corrections:** a memory with `corrects: <id>` invalidates the memory it corrects when retained (the wrong postmortem in week 7 is corrected in week 9).
10. **Approval is bound** to the proposal id, its hash, the system's state version and a 15-minute expiry. A judge-injected fault bumps the state version, so an old approval is void and the agents look again.

## How Hindsight is used

Adapter: `apps/api/src/memory/hindsight.store.ts` (mapping in `hindsight.mapping.ts`).

- **One document per memory.** `documentId` = REWIND id; the full record (with its integrity tag) is in metadata `rewind_record`; tags `rewind`, `kind:*`, `provenance:*`, `service:*`, `arch:*`; retain timestamp = when it was learned. Every new outcome is a new document; re-retaining an id replaces it.
- **Recall** asks for raw facts (`world`, `experience`) filtered to `rewind` tags, groups facts back into records by document, validates each against the contract schema and drops anything else (foreign facts, observations, malformed or mismatched metadata).
- **Trust state is not Hindsight's.** Success/failure counts and invalidation come from REWIND's trust ledger (`trust-ledger.ts`; in memory now, Firestore later), so a payload that claims a good track record changes nothing. Invalidation also tags the Hindsight document for the Memory Explorer.
- **Reflect** (bank mission set at creation) is for the Memory Explorer's pattern summaries only; it never chooses an action.
- **When REWIND writes:** at seeding (scenario memories and the 20 postmortem lessons), when an engineer adds a note, and after every verified action: a resolution if the system recovered, a failure if it did not. Corrections invalidate the memory they correct.
- **When REWIND reads:** during each investigation, with several queries (symptoms, affected services, the incident title) merged by best rank; then every recalled record goes through the six gates and the score against the live system.
- **Experiments** use a fresh bank per run (`rewind-exp-<runId>`) so the arms never share memory.
