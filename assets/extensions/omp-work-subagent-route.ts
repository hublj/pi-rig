/**
 * PiRig subagent model routing for OMP.
 *
 * OMP resolves `task` children from the `task` role, an agent frontmatter
 * model, or a per-call override. Those are all model-controlled defaults. When
 * the user pins a subagent model in PiRig, this extension replaces every
 * spawn's attempt-ordered patterns at the `before_subagent_spawn` boundary, so
 * the child cannot quietly choose a more expensive model. An empty variable
 * keeps OMP's native inheritance (the parent session model).
 */

interface SpawnApi {
  on(
    event: 'before_subagent_spawn',
    handler: () => unknown,
  ): void
}

export default function ompWorkSubagentRoute(pi: SpawnApi): void {
  pi.on('before_subagent_spawn', () => {
    const model = process.env.PIRIG_OMP_SUBAGENT_MODEL?.trim()
    if (!model) return undefined
    return { model, note: 'Model pinned in PiRig settings.' }
  })
}
