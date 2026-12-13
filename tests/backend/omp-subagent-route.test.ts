import { afterEach, describe, expect, it } from 'vitest'
import ompWorkSubagentRoute from '../../assets/extensions/omp-work-subagent-route'

let handler: (() => unknown) | undefined
const api = {
  on(event: 'before_subagent_spawn', next: () => unknown) {
    expect(event).toBe('before_subagent_spawn')
    handler = next
  },
}

afterEach(() => {
  delete process.env.PIRIG_OMP_SUBAGENT_MODEL
  handler = undefined
})

describe('OMP subagent model routing', () => {
  it('replaces every spawn with the model pinned in PiRig', () => {
    process.env.PIRIG_OMP_SUBAGENT_MODEL = 'openai/gpt-5.6-luna'
    ompWorkSubagentRoute(api)
    expect(handler?.()).toEqual({ model: 'openai/gpt-5.6-luna', note: 'Model pinned in PiRig settings.' })
  })

  it('keeps OMP native inheritance when the setting is empty', () => {
    process.env.PIRIG_OMP_SUBAGENT_MODEL = '  '
    ompWorkSubagentRoute(api)
    expect(handler?.()).toBeUndefined()
  })
})
