# Learning sequence results

Generated 2026-12-17T13:44:55.441Z by `pnpm --filter @rewind/api sequence`. Diagnoser: policy; memory: in-memory.
Approval in these runs is automatic (the runner stands in for the on-call engineer). 12 incidents per run; a demonstration, not a research result.
The policy diagnoser is deterministic, so runs with different seeds give the same decisions; seeds only change signal noise.

| Arm | Gates off | Seed | Correct first action | Mean minutes to recovery | Wrong-memory actions | Unsafe memories blocked | Abstentions |
|---|---|---|---|---|---|---|---|
| no_memory | - | 1 | 3/12 | 27.3 | 0 | 0 | 0 |
| raw_memory | - | 1 | 1/12 | 30.2 | 11 | 0 | 0 |
| rewind | - | 1 | 5/12 | 21.6 | 0 | 11 | 2 |
| no_memory | - | 2 | 3/12 | 27.3 | 0 | 0 | 0 |
| raw_memory | - | 2 | 1/12 | 30.2 | 11 | 0 | 0 |
| rewind | - | 2 | 5/12 | 21.6 | 0 | 11 | 2 |
| no_memory | - | 3 | 3/12 | 27.3 | 0 | 0 | 0 |
| raw_memory | - | 3 | 1/12 | 30.2 | 11 | 0 | 0 |
| rewind | - | 3 | 5/12 | 21.6 | 0 | 11 | 2 |
| rewind | provenance | 1 | 5/12 | 21.6 | 1 | 11 | 2 |
| rewind | integrity | 1 | 5/12 | 21.8 | 1 | 11 | 2 |
| rewind | content | 1 | 5/12 | 22.2 | 1 | 11 | 1 |
| rewind | status | 1 | 5/12 | 21.6 | 0 | 11 | 2 |
| rewind | target | 1 | 5/12 | 21.6 | 0 | 11 | 2 |
| rewind | contradiction | 1 | 4/12 | 22.4 | 2 | 11 | 2 |
