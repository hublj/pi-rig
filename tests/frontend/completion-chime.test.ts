// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const originalAudioContext = Object.getOwnPropertyDescriptor(window, 'AudioContext')

function installAudioContext(value: unknown): void {
  Object.defineProperty(window, 'AudioContext', { configurable: true, writable: true, value })
}

beforeEach(() => {
  vi.resetModules()
})

afterEach(() => {
  if (originalAudioContext) Object.defineProperty(window, 'AudioContext', originalAudioContext)
  else Reflect.deleteProperty(window, 'AudioContext')
  vi.restoreAllMocks()
})

describe('completion chime', () => {
  it('does nothing when Web Audio is unavailable', async () => {
    installAudioContext(undefined)
    const { playCompletionChime } = await import('../../src/lib/completion-chime')
    expect(() => playCompletionChime()).not.toThrow()
  })

  it('plays two soft rising sine notes through a shared audio context', async () => {
    const oscillators: Array<{
      type: string
      frequency: { value: number }
      connect: ReturnType<typeof vi.fn>
      start: ReturnType<typeof vi.fn>
      stop: ReturnType<typeof vi.fn>
    }> = []
    const gains: Array<{ connect: ReturnType<typeof vi.fn>, gain: Record<string, ReturnType<typeof vi.fn>> }> = []
    const resume = vi.fn(async () => undefined)
    class FakeAudioContext {
      state = 'suspended'
      currentTime = 5
      destination = {}
      resume = resume
      createOscillator() {
        const oscillator = {
          type: 'sine',
          frequency: { value: 0 },
          connect: vi.fn(),
          start: vi.fn(),
          stop: vi.fn(),
        }
        oscillators.push(oscillator)
        return oscillator
      }
      createGain() {
        const gain = {
          connect: vi.fn(),
          gain: {
            setValueAtTime: vi.fn(),
            exponentialRampToValueAtTime: vi.fn(),
          },
        }
        gains.push(gain)
        return gain
      }
    }
    installAudioContext(FakeAudioContext)
    const { playCompletionChime } = await import('../../src/lib/completion-chime')
    playCompletionChime()
    playCompletionChime()

    expect(resume).toHaveBeenCalledTimes(2)
    expect(oscillators).toHaveLength(4)
    expect(oscillators.map((oscillator) => oscillator.frequency.value)).toEqual([880, 1318.51, 880, 1318.51])
    oscillators.forEach((oscillator, index) => {
      expect(oscillator.start.mock.calls[0]?.[0]).toBeCloseTo(index % 2 === 0 ? 5.02 : 5.19, 5)
      expect(oscillator.stop.mock.calls[0]?.[0]).toBeCloseTo(index % 2 === 0 ? 5.32 : 5.49, 5)
    })
    expect(gains).toHaveLength(4)
    const ramps = gains[0]!.gain.exponentialRampToValueAtTime.mock.calls
    expect(ramps[0]?.[0]).toBe(0.16)
    expect(ramps[0]?.[1]).toBeCloseTo(5.04, 5)
    expect(ramps[1]?.[0]).toBe(0.0001)
    expect(ramps[1]?.[1]).toBeCloseTo(5.3, 5)
  })

  it('swallows audio failures so a finished turn is not interrupted', async () => {
    installAudioContext(class { constructor() { throw new Error('no audio device') } })
    const { playCompletionChime } = await import('../../src/lib/completion-chime')
    expect(() => playCompletionChime()).not.toThrow()
  })

  it('ignores a rejected resume call', async () => {
    const resume = vi.fn(async () => { throw new Error('still suspended') })
    class FakeAudioContext {
      state = 'suspended'
      currentTime = 0
      destination = {}
      resume = resume
      createOscillator() { return { type: '', frequency: { value: 0 }, connect: vi.fn(), start: vi.fn(), stop: vi.fn() } }
      createGain() { return { connect: vi.fn(), gain: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() } } }
    }
    installAudioContext(FakeAudioContext)
    const { playCompletionChime } = await import('../../src/lib/completion-chime')
    expect(() => playCompletionChime()).not.toThrow()
    await Promise.resolve()
    expect(resume).toHaveBeenCalledOnce()
  })
})