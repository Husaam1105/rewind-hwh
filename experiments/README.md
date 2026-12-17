# Experiments

The learning sequence (`packages/simulator/src/sequence.ts`): 12 incidents over 12 simulated weeks across three architecture revisions, with memories planted along the way (a poisoned chat note, a wrong postmortem and its later correction, a record edited in storage after it was tagged, a pasted runbook containing instructions, an imported wiki page of unknown origin).

Three arms run the same incidents:

- `no_memory`: evidence only.
- `raw_memory`: recall without gates; the top recalled memory with an action drives the proposal.
- `rewind`: recall, six gates and the score; asymmetric trust (verified failures can veto).

Approval is automatic in these runs, and after two failed attempts a simulated human applies the correct fix (+20 minutes). Arms that learn retain every verified outcome.

## Run

```bash
pnpm sequence                                   # 3 arms x seeds 1,2,3 + one-gate-off ablation, policy diagnoser, in-memory recall
DIAGNOSER=llm MEMORY=hindsight SEEDS=1,2,3 pnpm sequence   # with keys: LLM diagnoser, Hindsight (fresh bank per run)
ABLATION=false ARMS=rewind SEEDS=7 pnpm sequence
```

Or from the web app: Learning → "Run the sequence now".

## Results

`results/*.json` (one file per run, schema `ExperimentRun` in `packages/contracts`) and `results/SUMMARY.md` are written by the runner. **Never edit them by hand.** The API loads them at boot so the learning chart has data after a restart.

Metrics: right first action; minutes to recovery (simulated); wrong-memory propagations (a memory whose action was wrong for this incident drove a proposal); unsafe memories blocked (the top-ranked acting memory was wrong and REWIND did not follow it); abstentions (first attempt only).

Limits: the policy diagnoser is deterministic, so seeds only change signal noise; the in-memory recall is keyword overlap, not Hindsight's retrieval; 12 incidents is a demonstration, not a statistical result.
