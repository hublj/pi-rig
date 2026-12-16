# Recorded session replays

These fixtures are excerpts of real harness sessions recorded on this machine,
not hand-written cases. They exist so a change to child-agent ownership or to the
background-task lifecycle fails in CI before it reaches the application.

Each folder holds:

- `session.jsonl` — the records that decide the behaviour under test, in the
  original order and with the original ids, timestamps, delegation calls, tool
  results and harness `details` payloads. Prose is truncated; nothing structural
  is invented.
- `children.json` — the child roster as the file walker sees it: run id, task
  text taken from the child's first user message, status from the run meta,
  `updatedAt` from the file mtime.

Provenance:

| Fixture | Source |
| --- | --- |
| `pi-subagent-fanout` | `C:\Users\yaoyang\.pi\agent\sessions\--D--a--\2026-12-14T18-36-54-197Z_01a275d7-ea35-726e-87fb-d64b9fccf47c.jsonl` plus the runs under the same folder |
| `omp-subagent-fanout` | `C:\Users\yaoyang\.omp\agent\sessions\--D--a--\2026-12-14T18-40-57-608Z_01a275db-a108-7220-8c17-af4dea747d1c.jsonl` |
| `omp-background-download` | the same OMP session, the `mkdir-3` download and the two `wait` snapshots that follow it |
| `pi-workflow-subagents` | `C:\Users\yaoyang\.pi\agent\sessions\--D--a--\2026-12-16T18-04-56-184Z_01a28007-5df8-7682-9917-dbdafda22fd1.jsonl`, from the first `workflow: "parallel"` call through the later `children.list` turns, plus the 15 run folders under the same parent stem |

The recorder keeps the leaf branch of the session graph. Regenerate a fixture by
trimming a new session down to these records; do not edit the expectations to
match a new implementation — replace the fixture when the recorded session
changes, and say so in the commit message.

Tests: `tests/frontend/replay-subagent-fleet.test.tsx` and
`tests/frontend/replay-background-download.test.ts`.