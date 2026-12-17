# Learning sequence (blueprint section 17)

A scripted "quarter" of 12 incidents on the same system, with architecture changes between them (arch-rev-3 → arch-rev-4 → arch-rev-5), run three ways on fresh memory banks:

1. **No memory** — agents only.
2. **Raw Hindsight** — agents with recall, no gates.
3. **REWIND** — recall + gates + outcome learning.

Per incident, record: correct first action, virtual minutes to verified recovery, wrong-memory propagation (a bad memory reached an action), unsafe proposals blocked. At least three runs per arm; report ranges. Store results as JSON in `results/` (files ending `.local.json` are git-ignored scratch runs).

Gate ablation: rerun the REWIND arm with each gate disabled in turn (`assessMemory(..., { disabledGates })`).

Never fabricate or edit results. If raw memory gets lucky on a run, report it.
