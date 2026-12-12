import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ExtensionAPI } from 'prime-agent'
import { EXTENSION_INJECTIONS, SHIPPED_EXTENSION_FILENAMES, type ExtensionInjection } from '../../electron/main/extension-manifest'
import type { OmpExtensionApi } from '../../assets/extensions/omp-work-browser'
import type { PiFastModeExtensionApi } from '../../assets/extensions/pi-work-fast-mode'

type Registration = { kind: 'tool' | 'command' | 'event'; name: string }

interface Fixture {
  api: object
  registrations: Registration[]
}

type PrimeFixtureApi = Pick<ExtensionAPI, 'registerTool'> & HostEvents
type PiFixtureApi = PiFastModeExtensionApi & Omit<OmpExtensionApi, 'typebox'> & HostEvents

function primeHost(): Fixture {
  const registrations: Registration[] = []
  const target: PrimeFixtureApi = {
    registerTool: (tool) => { registrations.push({ kind: 'tool', name: tool.name }) },
    on: (event) => { registrations.push({ kind: 'event', name: event }) },
    getAllTools: () => [],
    appendEntry: () => undefined,
  }
  const api = new Proxy(target, {
    get(object, property, receiver) {
      // Model the absent optional shim that shipped files probe before using their dynamic-import fallback.
      if (property === 'typebox') return undefined
      if (!(property in object)) throw new Error(`Prime fixture does not inject ${String(property)}`)
      return Reflect.get(object, property, receiver)
    },
  })
  return { api, registrations }
}

interface HostEvents {
  on(event: string, handler: (event: unknown) => unknown): void
  getAllTools(): unknown[]
  appendEntry(customType: string, data?: unknown): void
}

type OmpFixtureApi = OmpExtensionApi & HostEvents

function ompHost(): Fixture {
  const registrations: Registration[] = []
  const schema = (kind: string) => (...args: unknown[]) => ({ kind, args })
  const target: OmpFixtureApi = {
    typebox: {
      Type: {
        Object: schema('object'),
        String: schema('string'),
        Number: schema('number'),
        Boolean: schema('boolean'),
        Array: schema('array'),
        Enum: schema('enum'),
        Optional: schema('optional'),
      },
    },
    registerTool: (tool) => { registrations.push({ kind: 'tool', name: tool.name }) },
    on: (event: string) => { registrations.push({ kind: 'event', name: event }) },
    getAllTools: () => [],
    appendEntry: () => undefined,
  }
  const api = new Proxy(target, {
    get(object, property, receiver) {
      if (typeof property === 'symbol' || property === 'then' || property === 'constructor') return Reflect.get(object, property, receiver)
      if (!(property in object)) throw new Error(`OMP fixture does not inject ${String(property)}`)
      return Reflect.get(object, property, receiver)
    },
  })
  return { api, registrations }
}

function piHost(): Fixture {
  const registrations: Registration[] = []
  const target: PiFixtureApi = {
    registerTool: (tool) => { registrations.push({ kind: 'tool', name: tool.name }) },
    registerCommand: (name: string) => { registrations.push({ kind: 'command', name }) },
    on: (event: string) => { registrations.push({ kind: 'event', name: event }) },
    getAllTools: () => [],
    appendEntry: () => undefined,
  }
  const api = new Proxy(target, {
    get(object, property, receiver) {
      if (typeof property === 'symbol' || property === 'then' || property === 'constructor') return Reflect.get(object, property, receiver)
      // Model the absent optional shim that shipped files probe before using their dynamic-import fallback.
      if (property === 'typebox') return undefined
      if (!(property in object)) throw new Error(`Pi fixture does not inject ${String(property)}`)
      return Reflect.get(object, property, receiver)
    },
  })
  return { api, registrations }
}

const fixtureFactories = {
  omp: ompHost,
  pi: piHost,
}

const expectedRegistrations: Record<string, Registration[]> = {
  'omp-work-browser.ts': [
    ...['terminal_read', 'browser_tabs', 'browser_navigate', 'browser_screenshot', 'browser_read_page', 'browser_click', 'browser_type', 'browser_press_key', 'browser_scroll', 'browser_evaluate'].map((name) => ({ kind: 'tool' as const, name })),
  ],
  'omp-work-ask-user.ts': [{ kind: 'tool', name: 'ask_user' }],
  'omp-work-collaboration.ts': [
    ...['pirig_session_list', 'pirig_session_models', 'pirig_session_create', 'pirig_session_read', 'pirig_session_send', 'pirig_session_wait'].map((name) => ({ kind: 'tool' as const, name })),
  ],
  'omp-work-schedules.ts': [
    ...['scheduled_tasks_list', 'scheduled_task_create_once', 'scheduled_task_create_recurring', 'scheduled_task_update', 'scheduled_task_manage'].map((name) => ({ kind: 'tool' as const, name })),
  ],
  'omp-work-context-prefix.ts': [{ kind: 'event', name: 'before_agent_start' }],
  // Deliberately shadows the built-in tool: the extension re-registers `bash`
  // so command output is decoded with the OEM code page on Windows.
  'omp-work-shell-output.ts': [{ kind: 'tool', name: 'bash' }],
  'pi-work-fast-mode.ts': [
    { kind: 'command', name: 'pirig-fast-mode' },
    { kind: 'event', name: 'before_provider_request' },
  ],
}

const brokerVariables: Partial<Record<ExtensionInjection['capability'], readonly [string, string]>> = {
  browser: ['PIRIG_BROWSER_URL', 'PIRIG_BROWSER_TOKEN'],
  schedule: ['PIRIG_SCHEDULE_URL', 'PIRIG_SCHEDULE_TOKEN'],
  collaboration: ['PIRIG_COLLABORATION_URL', 'PIRIG_COLLABORATION_TOKEN'],
}

const LEGACY_UNPREFIXED_TOOLS = [
  'ask_user', 'terminal_read', 'browser_tabs', 'browser_navigate', 'browser_screenshot', 'browser_read_page',
  'browser_click', 'browser_type', 'browser_press_key', 'browser_scroll', 'browser_evaluate',
  'scheduled_tasks_list', 'scheduled_task_create_once', 'scheduled_task_create_recurring',
  'scheduled_task_update', 'scheduled_task_manage',
  // An intentional override, not a new namespaced tool: the shell-output
  // extension replaces the built-in `bash` tool so Windows OEM output decodes.
  'bash',
]

async function loadExtension(injection: ExtensionInjection, configured: boolean) {
  vi.resetModules()
  vi.unstubAllEnvs()
  const variables = brokerVariables[injection.capability]
  if (configured && variables) {
    vi.stubEnv(variables[0], 'http://127.0.0.1:1/')
    vi.stubEnv(variables[1], 'inert-test-token')
  }
  const url = pathToFileURL(join(process.cwd(), 'assets', 'extensions', injection.filename)).href
  return (await import(url)).default as (api: object) => void | Promise<void>
}

afterEach(() => {
  vi.unstubAllEnvs()
  vi.resetModules()
})

describe('shipped extension contracts', () => {
  it('initializes every manifest injection against its genuine host surface', async () => {
    for (const filename of SHIPPED_EXTENSION_FILENAMES) {
      expect(expectedRegistrations[filename], `Missing registration contract for ${filename}`).toBeDefined()
    }
    for (const [harness, injections] of Object.entries(EXTENSION_INJECTIONS)) {
      for (const injection of injections) {
        for (const configured of [false, true]) {
          const fixture = fixtureFactories[harness as keyof typeof fixtureFactories]()
          const factory = await loadExtension(injection, configured)
          await factory(fixture.api)
          const expected = expectedRegistrations[injection.filename]
          expect(fixture.registrations, `${harness}/${injection.filename} configured=${configured}`).toEqual(
            configured || !brokerVariables[injection.capability] ? expected : [],
          )
        }
      }
    }
  })

  it('rejects an extension that reaches for a capability its host does not inject', () => {
    const badExtension = (api: OmpExtensionApi) => {
      api.typebox!.Type.Object({})
    }
    expect(() => badExtension(ompHost().api as OmpExtensionApi)).not.toThrow()
    expect(() => badExtension(primeHost().api as OmpExtensionApi)).toThrow()
    expect(() => badExtension(piHost().api as OmpExtensionApi)).toThrow()
  })

  it('keeps tool registrations namespaced', () => {
    // The allow-list only shrinks as legacy tools are renamed. See #192.
    for (const registrations of Object.values(expectedRegistrations)) {
      for (const registration of registrations) {
        if (registration.kind !== 'tool') continue
        expect(registration.name.startsWith('pirig_') || LEGACY_UNPREFIXED_TOOLS.includes(registration.name)).toBe(true)
      }
    }
  })

  it('rejects properties outside each host fixture from the proxy trap', () => {
    for (const [harness, factory] of Object.entries(fixtureFactories)) {
      const fixture = factory()
      expect(() => Reflect.get(fixture.api, 'unsupportedCapability'), harness).toThrow(`${harness === 'omp' ? 'OMP' : 'Pi'} fixture does not inject unsupportedCapability`)
    }
  })

  it('derives the shipped inventory from the actual extension directory', () => {
    const actual = readdirSync(join(process.cwd(), 'assets', 'extensions'), { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith('.ts'))
      .map((entry) => entry.name)
      .sort()
    expect(SHIPPED_EXTENSION_FILENAMES).toEqual(actual)
  })
})
