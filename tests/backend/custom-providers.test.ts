import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import * as yaml from 'js-yaml'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { customModelsPath, deleteCustomProvider, probeCustomModels, readCustomProviders, saveCustomProvider } from '../../electron/main/custom-providers'

const dirs: string[] = []
const MASK = '\u2022\u2022\u2022'
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function home(): string {
  const dir = mkdtempSync(join(tmpdir(), 'pirig-custom-models-'))
  dirs.push(dir)
  return dir
}

/** Write a pre-existing models file, creating the harness agent directory first. */
function writeFile(file: string, content: string): void {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, content)
}

const saveInput = {
  id: 'demo',
  name: 'Demo Cloud',
  api: 'openai-completions' as const,
  baseUrl: 'https://api.demo.test/v1',
  apiKey: 'sk-demo-key',
  models: [{ id: 'demo-chat', name: 'Demo Chat', reasoning: true, contextWindow: 128000, maxTokens: 8192 }],
}

describe('custom providers: JSON harnesses', () => {
  it('writes a new provider into the harness models file', async () => {
    const root = home()
    const snapshot = await saveCustomProvider('pi', saveInput, root)
    expect(snapshot.path).toBe(join(root, '.pi', 'agent', 'models.json'))
    expect(snapshot.providers).toHaveLength(1)
    expect(snapshot.providers[0]).toMatchObject({ id: 'demo', name: 'Demo Cloud', api: 'openai-completions', baseUrl: 'https://api.demo.test/v1', hasApiKey: true })
    const file = JSON.parse(readFileSync(snapshot.path, 'utf8'))
    expect(file.providers.demo.models[0]).toMatchObject({ id: 'demo-chat', reasoning: true, contextWindow: 128000, maxTokens: 8192 })
  })

  it('keeps unrendered fields, the stored key and other providers', async () => {
    const root = home()
    const file = join(root, '.omp', 'agent', 'models.json')
    const existing = {
      providers: {
        demo: { baseUrl: 'https://old.test/v1', api: 'openai-completions', apiKey: 'sk-stored', compat: { supportsDeveloperRole: false }, discovery: { type: 'ollama' }, models: [{ id: 'demo-chat', premiumMultiplier: 2 }] },
        other: { baseUrl: 'https://other.test/v1', api: 'openai-completions', models: [{ id: 'x' }] },
      },
    }
    writeFile(file, JSON.stringify(existing))
    const snapshot = await saveCustomProvider('omp', { ...saveInput, apiKey: undefined, name: undefined }, root)
    const saved = JSON.parse(readFileSync(file, 'utf8'))
    expect(saved.providers.other).toEqual(existing.providers.other)
    expect(saved.providers.demo.apiKey).toBe('sk-stored')
    expect(saved.providers.demo.compat).toEqual({ supportsDeveloperRole: false })
    expect(saved.providers.demo.discovery).toEqual({ type: 'ollama' })
    expect(saved.providers.demo.name).toBeUndefined()
    expect(saved.providers.demo.models[0].premiumMultiplier).toBe(2)
    expect(saved.providers.demo.models[0].contextWindow).toBe(128000)
    expect(snapshot.providers[0].apiKeyPreview).toBe(`${MASK}ored`)
  })

  it('round-trips a model image-input declaration', async () => {
    const root = home()
    await saveCustomProvider('pi', { ...saveInput, models: [{ id: 'demo-chat', input: ['text', 'image'] }] }, root)
    const saved = JSON.parse(readFileSync(join(root, '.pi', 'agent', 'models.json'), 'utf8'))
    expect(saved.providers.demo.models[0].input).toEqual(['text', 'image'])
    const snapshot = await readCustomProviders('pi', root)
    expect(snapshot.providers[0]?.models[0]?.input).toEqual(['text', 'image'])
  })

  it('keeps an existing image declaration when a save omits the field', async () => {
    const root = home()
    const file = join(root, '.pi', 'agent', 'models.json')
    writeFile(file, JSON.stringify({ providers: { demo: { baseUrl: 'https://a.test/v1', api: 'openai-completions', models: [{ id: 'demo-chat', name: 'Old', input: ['text', 'image'] }] } } }))
    await saveCustomProvider('pi', { ...saveInput, models: [{ id: 'demo-chat', name: 'New' }] }, root)
    const saved = JSON.parse(readFileSync(file, 'utf8'))
    expect(saved.providers.demo.models[0]).toEqual({ id: 'demo-chat', name: 'New', input: ['text', 'image'] })
  })

  it('clears a stored key only when asked', async () => {
    const root = home()
    await saveCustomProvider('pi', saveInput, root)
    await saveCustomProvider('pi', { ...saveInput, apiKey: undefined, clearApiKey: true }, root)
    const saved = JSON.parse(readFileSync(customModelsPath('pi', root), 'utf8'))
    expect(saved.providers.demo.apiKey).toBeUndefined()
  })

  it('deletes a provider and leaves the rest of the file intact', async () => {
    const root = home()
    const file = join(root, '.pi', 'agent', 'models.json')
    writeFile(file, JSON.stringify({ fallbackImageCountBudget: 7, providers: { demo: { baseUrl: 'https://a.test/v1' }, keep: { baseUrl: 'https://b.test/v1' } } }))
    const snapshot = await deleteCustomProvider('pi', 'demo', root)
    expect(snapshot.providers.map((provider) => provider.id)).toEqual(['keep'])
    expect(JSON.parse(readFileSync(file, 'utf8')).fallbackImageCountBudget).toBe(7)
  })

  it('also forgets the stored credential for that provider', async () => {
    const root = home()
    const models = join(root, '.pi', 'agent', 'models.json')
    const auth = join(root, '.pi', 'agent', 'auth.json')
    writeFile(models, JSON.stringify({ providers: { demo: { baseUrl: 'https://a.test/v1' } } }))
    writeFile(auth, JSON.stringify({ demo: { type: 'api_key', key: 'sk-demo' }, other: { type: 'api_key', key: 'sk-other' } }))
    await deleteCustomProvider('pi', 'demo', root)
    expect(JSON.parse(readFileSync(auth, 'utf8'))).toEqual({ other: { type: 'api_key', key: 'sk-other' } })
  })

  it('never rewrites a credential file it cannot parse', async () => {
    const root = home()
    const auth = join(root, '.pi', 'agent', 'auth.json')
    writeFile(auth, '{ broken')
    await deleteCustomProvider('pi', 'demo', root)
    expect(readFileSync(auth, 'utf8')).toBe('{ broken')
  })

  it('refuses to overwrite an unparsable file', async () => {
    const root = home()
    const file = join(root, '.pi', 'agent', 'models.json')
    writeFile(file, '{ not json')
    await expect(saveCustomProvider('pi', saveInput, root)).rejects.toThrow(/could not be parsed/)
    expect(readFileSync(file, 'utf8')).toBe('{ not json')
  })

  it('validates the provider id, the base URL and duplicate model ids', async () => {
    const root = home()
    await expect(saveCustomProvider('pi', { ...saveInput, id: 'bad id' }, root)).rejects.toThrow(/provider id/)
    await expect(saveCustomProvider('pi', { ...saveInput, baseUrl: 'ftp://x.test' }, root)).rejects.toThrow(/http/)
    await expect(saveCustomProvider('pi', { ...saveInput, models: [{ id: 'a' }, { id: 'a' }] }, root)).rejects.toThrow(/listed twice/)
  })
})

describe('custom providers: OMP YAML file', () => {
  it('writes models.yml and keeps the other entries', async () => {
    const root = home()
    const file = join(root, '.omp', 'agent', 'models.yml')
    writeFile(file, yaml.dump({ providers: { '127': { baseUrl: 'http://127.0.0.1:3425/v1', api: 'openai-completions', apiKey: 'magpie', models: [{ id: '1/deepseek-flash', reasoning: true }] } } }))
    const snapshot = await saveCustomProvider('omp', saveInput, root)
    expect(snapshot.path).toBe(file)
    expect(snapshot.providers.map((provider) => provider.id)).toEqual(['127', 'demo'])
    const parsed = yaml.load(readFileSync(file, 'utf8')) as { providers: Record<string, { models: Array<Record<string, unknown>> }> }
    expect(parsed.providers['127'].models[0]).toMatchObject({ id: '1/deepseek-flash', reasoning: true })
    expect(parsed.providers.demo.models[0].id).toBe('demo-chat')
  })

  it('lists providers from an existing YAML config', async () => {
    const root = home()
    const file = join(root, '.omp', 'agent', 'models.yml')
    writeFile(file, 'providers:\n  sensenova:\n    baseUrl: https://token.sensenova.cn/v1\n    api: openai-completions\n    apiKey: sk-test-1234\n    models:\n      - id: kimi-k3\n')
    const snapshot = await readCustomProviders('omp', root)
    expect(snapshot.providers[0]).toMatchObject({ id: 'sensenova', baseUrl: 'https://token.sensenova.cn/v1', hasApiKey: true, apiKeyPreview: `${MASK}1234` })
    expect(snapshot.providers[0].models).toEqual([{ id: 'kimi-k3' }])
  })

  it('refuses a keyless provider for OMP, which would invalidate its whole file', async () => {
    const root = home()
    await expect(saveCustomProvider('omp', { ...saveInput, apiKey: undefined }, root)).rejects.toThrow(/no API key/)
    expect((await readCustomProviders('omp', root)).providers).toEqual([])
  })

  it('writes one provider into every installed harness and records auth for OMP only', async () => {
    const root = home()
    mkdirSync(join(root, '.pi', 'agent'), { recursive: true })
    mkdirSync(join(root, '.omp', 'agent'), { recursive: true })
    const keyless = { ...saveInput, apiKey: undefined, auth: 'none' as const }
    const snapshot = await saveCustomProvider('pi', keyless, root)
    expect(snapshot.targets).toEqual(['omp', 'pi'])
    expect(snapshot.providers[0]?.sources).toEqual(['omp', 'pi'])
    const ompEntry = (yaml.load(readFileSync(join(root, '.omp', 'agent', 'models.yml'), 'utf8')) as { providers: Record<string, Record<string, unknown>> }).providers.demo
    expect(ompEntry.auth).toBe('none')
    expect(ompEntry.apiKey).toBeUndefined()
    expect(ompEntry.models).toEqual([{ id: 'demo-chat', name: 'Demo Chat', reasoning: true, contextWindow: 128000, maxTokens: 8192 }])
    // Pi has no auth field: it must not receive an OMP-only key.
    const piEntry = JSON.parse(readFileSync(join(root, '.pi', 'agent', 'models.json'), 'utf8')).providers.demo
    expect(piEntry.auth).toBeUndefined()
    expect(piEntry.baseUrl).toBe('https://api.demo.test/v1')
  })

  it('ignores a legacy harness directory left behind by a one-off install', async () => {
    const root = home()
    mkdirSync(join(root, '.pi', 'agent'), { recursive: true })
    mkdirSync(join(root, '.prime', 'agent'), { recursive: true })
    writeFile(join(root, '.prime', 'agent', 'auth.json'), '{}')
    const snapshot = await saveCustomProvider('pi', saveInput, root)
    expect(snapshot.targets).toEqual(['pi'])
    expect(existsSync(join(root, '.prime', 'agent', 'models.json'))).toBe(false)
  })

  it('deletes the provider from every harness that defined it', async () => {
    const root = home()
    mkdirSync(join(root, '.pi', 'agent'), { recursive: true })
    mkdirSync(join(root, '.omp', 'agent'), { recursive: true })
    writeFile(join(root, '.pi', 'agent', 'models.json'), JSON.stringify({ providers: { demo: { baseUrl: 'https://a.test/v1' }, keep: { baseUrl: 'https://b.test/v1' } } }))
    writeFile(join(root, '.omp', 'agent', 'models.yml'), yaml.dump({ providers: { demo: { baseUrl: 'https://a.test/v1', apiKey: 'k' }, other: { baseUrl: 'https://c.test/v1' } } }))
    const snapshot = await deleteCustomProvider('omp', 'demo', root)
    expect(snapshot.providers.map((provider) => provider.id)).toEqual(['keep', 'other'].sort((left, right) => (left === right ? 0 : left < right ? -1 : 1)))
    expect(JSON.parse(readFileSync(join(root, '.pi', 'agent', 'models.json'), 'utf8')).providers.demo).toBeUndefined()
  })
})

describe('probeCustomModels', () => {
  it('reads model ids and limits from an OpenAI-compatible endpoint', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ data: [{ id: 'm-1', context_length: 32000 }, { id: 'm-2', name: 'Model Two', max_output_tokens: 4096 }, { id: 'm-2' }] }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    const result = await probeCustomModels({ api: 'openai-completions', baseUrl: 'https://api.demo.test/v1/', apiKey: 'sk-test' })
    expect(result.models).toEqual([{ id: 'm-1', contextWindow: 32000 }, { id: 'm-2', name: 'Model Two', maxTokens: 4096 }])
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, { headers: Record<string, string> }]
    expect(url).toBe('https://api.demo.test/v1/models')
    expect(init.headers.authorization).toBe('Bearer sk-test')
  })

  it('never runs a shell-command key and reports HTTP failures', async () => {
    const fetchMock = vi.fn(async () => new Response('nope', { status: 401, statusText: 'Unauthorized' }))
    vi.stubGlobal('fetch', fetchMock)
    await expect(probeCustomModels({ api: 'anthropic-messages', baseUrl: 'https://api.demo.test', apiKey: '!op read secret' }))
      .rejects.toThrow(/HTTP 401/)
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, { headers: Record<string, string> }]
    expect(url).toBe('https://api.demo.test/v1/models')
    expect(init.headers.authorization).toBeUndefined()
  })
})
