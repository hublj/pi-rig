/**
 * The "add a model provider in the app" surface.
 *
 * PiRig never executes models itself: each harness (Prime, OMP, Pi) reads its
 * own model configuration file, so a provider added in the UI is written to the
 * exact file that harness already reloads:
 *
 * - Prime  `~/.prime/agent/models.json`  (JSON, see prime-agent docs/models.md)
 * - Pi     `~/.pi/agent/models.json`     (JSON)
 * - OMP    `~/.omp/agent/models.yml`     (YAML, the format the OMP app writes)
 *
 * Edits are upserts: provider keys the form does not render (`discovery`,
 * `compat`, `transport`, `auth`, custom headers, unknown model fields) survive
 * untouched, so a hand-written or app-generated config never loses data.
 */
import { existsSync, readFileSync } from 'node:fs'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { dump as dumpYaml, load as loadYaml } from 'js-yaml'
import type { HarnessId } from '../../src/types/api'
import {
  CUSTOM_PROVIDER_APIS,
  type CustomModelEntry,
  type CustomModelProbeRequest,
  type CustomModelProbeResult,
  type CustomProvidersSnapshot,
  type CustomProviderApi,
  type CustomProviderAuth,
  type CustomProviderSaveInput,
  type CustomProviderView,
} from '../../src/types/api/custom-providers'
import { HARNESSES } from './harness'
import { renameWithWindowsRetry } from './lib/durable-write'
import { isProviderId, requireString } from './validation'

export { CUSTOM_PROVIDER_APIS }

const MAX_PROVIDERS = 256
const MAX_MODELS_PER_PROVIDER = 200
const MAX_TOKENS_LIMIT = 100_000_000
const PROBE_TIMEOUT_MS = 15_000
const PROBE_MAX_BYTES = 2 * 1024 * 1024
const API_KEY_PREVIEW_LENGTH = 4

/** The model-configuration file that harness reads, preferring the format it already uses. */
export function customModelsPath(harness: HarnessId, home: string = homedir()): string {
  const dir = HARNESSES[harness].agentDir(home)
  if (harness === 'omp') {
    const yml = join(dir, 'models.yml')
    if (existsSync(yml)) return yml
    const yaml = join(dir, 'models.yaml')
    if (existsSync(yaml)) return yaml
    const json = join(dir, 'models.json')
    if (existsSync(json)) return json
    return yml
  }
  return join(dir, 'models.json')
}

function isYamlPath(file: string): boolean {
  return file.endsWith('.yml') || file.endsWith('.yaml')
}

/**
 * Harnesses a provider can be written to. A provider saved once should appear
 * after switching harnesses, so one form fans out to every installed harness.
 */
export const PROVIDER_TARGETS: readonly HarnessId[] = ['omp', 'pi']

export function isProviderTarget(value: unknown): value is HarnessId {
  return typeof value === 'string' && (PROVIDER_TARGETS as readonly string[]).includes(value)
}

/** Harnesses that already ran on this machine, plus the active one. */
export function providerTargets(active: HarnessId, home: string = homedir()): HarnessId[] {
  const installed = PROVIDER_TARGETS.filter((harness) => isHarnessInUse(harness, home))
  return installed.includes(active) ? installed : [...installed, active]
}

/**
 * Whether a harness has state on this machine: its agent directory exists.
 */
function isHarnessInUse(harness: HarnessId, home: string): boolean {
  return existsSync(HARNESSES[harness].agentDir(home))
}

interface ModelsDocument {
  /** Root object; mutated then written back. */
  root: Record<string, unknown>
  providers: Record<string, unknown>
}

async function readDocument(file: string): Promise<ModelsDocument> {
  if (!existsSync(file)) return { root: {}, providers: {} }
  const text = await readFile(file, 'utf8')
  let parsed: unknown
  try {
    parsed = isYamlPath(file) ? loadYaml(text) : JSON.parse(text)
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    throw new Error(`${file} could not be parsed (${reason}). Fix the file by hand; PiRig will not overwrite it.`)
  }
  if (parsed === null || parsed === undefined) return { root: {}, providers: {} }
  if (typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error(`${file} must contain a JSON/YAML object with a "providers" section.`)
  const root = parsed as Record<string, unknown>
  const providers = root.providers
  if (providers !== undefined && (typeof providers !== 'object' || providers === null || Array.isArray(providers))) {
    throw new Error(`${file} has a "providers" section that is not an object.`)
  }
  return { root, providers: (providers as Record<string, unknown> | undefined) ?? {} }
}

let writeCounter = 0

/** Replace one JSON file in a single step, so a reader never sees half of it. */
async function writeJsonAtomic(file: string, value: Record<string, unknown>): Promise<void> {
  await mkdir(dirname(file), { recursive: true })
  const text = `${JSON.stringify(value, null, 2)}\n`
  const temporary = `${file}.tmp-${process.pid}-${writeCounter++}`
  try {
    await writeFile(temporary, text, 'utf8')
    await renameWithWindowsRetry(rename, temporary, file, process.platform)
  } catch (error) {
    await rm(temporary, { force: true })
    throw error
  }
}

/**
 * Drop a provider's stored credential. Pi, Prime and OMP keep API keys (and OAuth
 * accounts) in `<agentDir>/auth.json` under the provider id; removing that entry is
 * what "delete the provider config" means for a key the GUI did not write itself.
 */
async function forgetStoredCredential(harness: HarnessId, id: string, home?: string): Promise<boolean> {
  const file = join(HARNESSES[harness].agentDir(home ?? homedir()), 'auth.json')
  if (!existsSync(file)) return false
  let parsed: unknown
  try {
    parsed = JSON.parse(await readFile(file, 'utf8'))
  } catch {
    // A hand-edited file that no longer parses is left alone; hiding it still works.
    return false
  }
  const root = asRecord(parsed)
  if (!root || !(id in root)) return false
  delete root[id]
  await writeJsonAtomic(file, root)
  return true
}

/** Replace the config in one step: the harness reloads this path and must never see a half-written file. */
async function writeDocument(file: string, root: Record<string, unknown>, providers: Record<string, unknown>): Promise<void> {
  await mkdir(dirname(file), { recursive: true })
  root.providers = Object.keys(providers).length ? providers : undefined
  const text = isYamlPath(file)
    ? dumpYaml(root, { lineWidth: -1, noRefs: true, sortKeys: false })
    : `${JSON.stringify(root, null, 2)}\n`
  const temporary = `${file}.tmp-${process.pid}-${writeCounter++}`
  try {
    await writeFile(temporary, text, 'utf8')
    await renameWithWindowsRetry(rename, temporary, file, process.platform)
  } catch (error) {
    await rm(temporary, { force: true })
    throw error
  }
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined
}

function asText(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined
}

function asApi(value: unknown): CustomProviderApi {
  return typeof value === 'string' && (CUSTOM_PROVIDER_APIS as readonly string[]).includes(value)
    ? (value as CustomProviderApi)
    : 'openai-completions'
}

function asModel(value: unknown): CustomModelEntry | null {
  const record = asRecord(value)
  const id = asText(record?.id)
  if (!record || !id) return null
  const entry: CustomModelEntry = { id }
  const name = asText(record.name)
  if (name) entry.name = name
  if (typeof record.reasoning === 'boolean') entry.reasoning = record.reasoning
  if (Array.isArray(record.input)) {
    const input = record.input.filter((kind): kind is 'text' | 'image' => kind === 'text' || kind === 'image')
    if (input.length) entry.input = input
  }
  if (typeof record.contextWindow === 'number' && Number.isFinite(record.contextWindow) && record.contextWindow > 0) entry.contextWindow = record.contextWindow
  if (typeof record.maxTokens === 'number' && Number.isFinite(record.maxTokens) && record.maxTokens > 0) entry.maxTokens = record.maxTokens
  return entry
}

function asAuth(value: unknown): CustomProviderAuth | undefined {
  return value === 'apiKey' || value === 'none' || value === 'oauth' ? value : undefined
}

function toView(id: string, value: unknown): CustomProviderView {
  const record = asRecord(value) ?? {}
  const apiKey = asText(record.apiKey)
  const models: CustomModelEntry[] = []
  if (Array.isArray(record.models)) {
    for (const model of record.models) {
      const entry = asModel(model)
      if (entry) models.push(entry)
    }
  }
  return {
    id,
    name: asText(record.name),
    api: asApi(record.api),
    baseUrl: asText(record.baseUrl) ?? '',
    hasApiKey: Boolean(apiKey),
    apiKeyPreview: apiKey && !apiKey.startsWith('!') ? `•••${apiKey.slice(-API_KEY_PREVIEW_LENGTH)}` : undefined,
    auth: asAuth(record.auth),
    models,
    sources: [],
  }
}

/**
 * The union of every installed harness's models file, so switching harnesses
 * does not hide a provider the user saved once. The active harness's copy wins
 * when two files disagree; `sources` records where each entry lives.
 */
export async function readCustomProviders(harness: HarnessId, home?: string): Promise<CustomProvidersSnapshot> {
  const targets = providerTargets(harness, home)
  const merged = new Map<string, { value: unknown; sources: HarnessId[] }>()
  for (const target of targets) {
    const document = await readDocument(customModelsPath(target, home))
    for (const [id, value] of Object.entries(document.providers)) {
      const existing = merged.get(id)
      if (!existing) merged.set(id, { value, sources: [target] })
      else {
        existing.sources.push(target)
        if (target === harness) existing.value = value
      }
    }
  }
  const providers = [...merged.entries()]
    .map(([id, item]) => ({ ...toView(id, item.value), sources: item.sources }))
    .sort((left, right) => left.id.localeCompare(right.id, 'en-US'))
  return { harness, path: customModelsPath(harness, home), providers, targets }
}

function requireHttpUrl(value: unknown, label: string): string {
  const text = requireString(value, label, { min: 1, max: 500, trim: true })
  let url: URL
  try { url = new URL(text) } catch { throw new TypeError(`${label} is not a valid URL`) }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new TypeError(`${label} must start with http:// or https://`)
  if (url.username || url.password) throw new TypeError(`${label} must not embed credentials`)
  return text
}

function requireOptionalText(value: unknown, label: string, max: number): string | undefined {
  if (value === undefined || value === null || value === '') return undefined
  return requireString(value, label, { min: 1, max, trim: true })
}

function requireOptionalCount(value: unknown, label: string): number | undefined {
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0 || value > MAX_TOKENS_LIMIT) {
    throw new TypeError(`${label} must be a positive whole number of tokens`)
  }
  return value
}

function normalizeModels(value: unknown): CustomModelEntry[] {
  if (!Array.isArray(value)) throw new TypeError('models must be an array')
  if (value.length > MAX_MODELS_PER_PROVIDER) throw new TypeError(`models cannot list more than ${MAX_MODELS_PER_PROVIDER} entries`)
  const seen = new Set<string>()
  const models: CustomModelEntry[] = []
  for (const [index, raw] of value.entries()) {
    const record = asRecord(raw)
    if (!record) throw new TypeError(`models[${index}] must be an object`)
    const id = requireString(record.id, `models[${index}].id`, { min: 1, max: 256, trim: true })
    if (id.startsWith('!')) throw new TypeError(`models[${index}].id must be a model id, not a shell command`)
    if (seen.has(id)) throw new TypeError(`Model "${id}" is listed twice`)
    seen.add(id)
    const model: CustomModelEntry = { id }
    const name = requireOptionalText(record.name, `models[${index}].name`, 256)
    if (name) model.name = name
    if (typeof record.reasoning === 'boolean') model.reasoning = record.reasoning
    if (Array.isArray(record.input)) {
      const input = record.input.filter((kind): kind is 'text' | 'image' => kind === 'text' || kind === 'image')
      model.input = input
    }
    const contextWindow = requireOptionalCount(record.contextWindow, `models[${index}].contextWindow`)
    if (contextWindow !== undefined) model.contextWindow = contextWindow
    const maxTokens = requireOptionalCount(record.maxTokens, `models[${index}].maxTokens`)
    if (maxTokens !== undefined) model.maxTokens = maxTokens
    models.push(model)
  }
  return models
}

function mergeModel(existing: unknown, input: CustomModelEntry): Record<string, unknown> {
  const previous = Array.isArray(existing)
    ? asRecord((existing as unknown[]).find((candidate) => asRecord(candidate)?.id === input.id))
    : undefined
  const merged: Record<string, unknown> = { ...previous, id: input.id }
  if (input.name === undefined) delete merged.name
  else merged.name = input.name
  if (input.reasoning === undefined) delete merged.reasoning
  else merged.reasoning = input.reasoning
  // An omitted `input` keeps whatever the file already declares, so a save that
  // only edits names or limits cannot silently drop a model's image support.
  // An explicit empty array is the "this model is text-only" signal.
  if (input.input === undefined) { /* keep the previous declaration */ }
  else if (input.input.length === 0) delete merged.input
  else merged.input = input.input
  if (input.contextWindow === undefined) delete merged.contextWindow
  else merged.contextWindow = input.contextWindow
  if (input.maxTokens === undefined) delete merged.maxTokens
  else merged.maxTokens = input.maxTokens
  return merged
}

/** Validation shared by every target file, so one bad field fails before anything is written. */
interface ValidatedProvider {
  id: string
  name?: string
  api?: CustomProviderApi
  baseUrl: string
  apiKey?: string
  clearApiKey?: boolean
  auth?: CustomProviderAuth
  models: CustomModelEntry[]
}

function validateProvider(input: CustomProviderSaveInput): ValidatedProvider {
  const id = requireString(input?.id, 'provider id', { min: 1, max: 64, trim: true })
  if (!isProviderId(id)) throw new TypeError('The provider id may only use letters, numbers, dot, dash and underscore')
  if (id.toLowerCase().startsWith('mcp:')) throw new TypeError('Provider ids cannot start with "mcp:"')
  if (input.api !== undefined && !(CUSTOM_PROVIDER_APIS as readonly string[]).includes(input.api)) {
    throw new TypeError(`Unsupported model API: ${input.api}`)
  }
  const baseUrl = requireHttpUrl(input.baseUrl, 'baseUrl')
  const name = requireOptionalText(input.name, 'provider name', 120)
  const apiKey = input.clearApiKey ? undefined : requireOptionalText(input.apiKey, 'API key', 4096)
  if (apiKey && (apiKey.includes('\n') || apiKey.includes('\r'))) throw new TypeError('The API key must be a single line')
  if (input.auth !== undefined && input.auth !== 'apiKey' && input.auth !== 'none' && input.auth !== 'oauth') {
    throw new TypeError(`Unsupported auth mode: ${input.auth}`)
  }
  return { id, name, api: input.api, baseUrl, apiKey, clearApiKey: input.clearApiKey, auth: input.auth, models: normalizeModels(input.models ?? []) }
}

async function writeProviderInto(harness: HarnessId, input: ValidatedProvider, home?: string): Promise<void> {
  const file = customModelsPath(harness, home)
  const document = await readDocument(file)
  if (Object.keys(document.providers).length >= MAX_PROVIDERS && !(input.id in document.providers)) {
    throw new TypeError(`${file} already defines ${MAX_PROVIDERS} providers`)
  }
  const existing = asRecord(document.providers[input.id]) ?? {}
  const entry: Record<string, unknown> = { ...existing }
  entry.baseUrl = input.baseUrl
  entry.api = input.api ?? asApi(existing.api)
  if (input.name === undefined) delete entry.name
  else entry.name = input.name
  // A stored key is kept unless the form supplies a new one or explicitly clears it.
  const keepKey = input.apiKey ?? (input.clearApiKey ? undefined : asText(existing.apiKey))
  // OMP rejects its whole models.yml when one provider lists models without a
  // key, which would hide every other provider too. `auth: none` marks a local
  // server that genuinely needs no key.
  const keylessAllowed = input.auth === 'none' || input.auth === 'oauth'
  if (harness === 'omp' && input.models.length > 0 && keepKey === undefined && !keylessAllowed) {
    throw new TypeError(`"${input.id}" lists models but has no API key. Add a key, or choose the no-key auth mode for a local server.`)
  }
  if (keepKey === undefined) delete entry.apiKey
  else entry.apiKey = keepKey
  // `auth` is an OMP field; other harnesses keep whatever their file already held.
  if (harness === 'omp') {
    if (input.auth === undefined) { /* keep the existing auth mode */ }
    else if (input.auth === 'apiKey') delete entry.auth
    else entry.auth = input.auth
  }
  entry.models = input.models.map((model) => mergeModel(existing.models, model))
  document.providers[input.id] = entry
  await writeDocument(file, document.root, document.providers)
}

/**
 * Insert or update one provider in every requested target, so a provider saved
 * once is still there after switching harnesses.
 */
export async function saveCustomProvider(harness: HarnessId, input: CustomProviderSaveInput, home?: string): Promise<CustomProvidersSnapshot> {
  const validated = validateProvider(input)
  const available = providerTargets(harness, home)
  const requested = input.targets?.length ? [...new Set(input.targets)] : available
  for (const target of requested) {
    if (!available.includes(target)) throw new TypeError(`Cannot write models for ${String(target)} on this machine`)
  }
  const targets = requested.includes(harness) ? requested : [...requested, harness]
  for (const target of targets) await writeProviderInto(target, validated, home)
  return readCustomProviders(harness, home)
}

/**
 * Remove a provider entirely: its models entry in every harness that defines it,
 * plus any credential the harness stored for that id. Hiding the row is the
 * renderer's job, so a provider with no config left still disappears at once.
 */
export async function deleteCustomProvider(harness: HarnessId, id: unknown, home?: string): Promise<CustomProvidersSnapshot> {
  const providerId = requireString(id, 'provider id', { min: 1, max: 64, trim: true })
  for (const target of providerTargets(harness, home)) {
    const file = customModelsPath(target, home)
    const document = await readDocument(file)
    if (providerId in document.providers) {
      delete document.providers[providerId]
      await writeDocument(file, document.root, document.providers)
    }
    await forgetStoredCredential(target, providerId, home)
  }
  return readCustomProviders(harness, home)
}

function probeUrl(request: CustomModelProbeRequest, baseUrl: string, apiKey: string | undefined): string {
  const base = baseUrl.replace(/\/+$/, '')
  if (request.api === 'google-generative-ai') {
    const url = new URL(`${base}/models`)
    if (apiKey) url.searchParams.set('key', apiKey)
    return url.toString()
  }
  if (request.api === 'anthropic-messages' && !/\/v\d+$/.test(base)) return `${base}/v1/models`
  return `${base}/models`
}

function probeHeaders(apiKey: string | undefined): Record<string, string> {
  const headers: Record<string, string> = { accept: 'application/json' }
  if (apiKey) headers.authorization = `Bearer ${apiKey}`
  return headers
}

/** Fetch a provider's model list so the form can fill the model rows in one click. */
export async function probeCustomModels(request: CustomModelProbeRequest): Promise<CustomModelProbeResult> {
  const api = asApi(request?.api)
  const baseUrl = requireHttpUrl(request?.baseUrl, 'baseUrl')
  const rawKey = requireOptionalText(request.apiKey, 'API key', 4096)
  // `!command` keys are shell commands for the harness; the GUI never runs them.
  const apiKey = rawKey && !rawKey.startsWith('!') ? rawKey : undefined
  let response: Response
  try {
    response = await fetch(probeUrl({ ...request, api }, baseUrl, apiKey), {
      headers: probeHeaders(apiKey),
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    })
  } catch (error) {
    const reason = error instanceof Error && error.name === 'TimeoutError' ? 'the request timed out' : error instanceof Error ? error.message : String(error)
    throw new Error(`Could not reach ${baseUrl} (${reason}). Check the address and that the server is running.`)
  }
  if (!response.ok) throw new Error(`${baseUrl} answered HTTP ${response.status} ${response.statusText}`.trim())
  const text = await response.text()
  if (text.length > PROBE_MAX_BYTES) throw new Error('The model list response was too large to read')
  let payload: unknown
  try { payload = JSON.parse(text) } catch { throw new Error('The endpoint did not return JSON') }
  const record = asRecord(payload)
  const list = Array.isArray(record?.data) ? record.data : Array.isArray(record?.models) ? record.models : null
  if (!list) throw new Error('The endpoint returned no model list. Add models by hand instead.')
  const models: CustomModelProbeResult['models'] = []
  for (const raw of list.slice(0, MAX_MODELS_PER_PROVIDER * 5)) {
    const item = asRecord(raw)
    const id = asText(item?.id) ?? asText(item?.name) ?? asText(item?.model)
    if (!item || !id) continue
    const plainId = id.startsWith('models/') ? id.slice('models/'.length) : id
    if (models.some((model) => model.id === plainId)) continue
    const model: CustomModelProbeResult['models'][number] = { id: plainId }
    const display = asText(item.display_name) ?? asText(item.name)
    if (display && display !== plainId) model.name = display
    const contextWindow = item.context_window ?? item.context_length ?? item.inputTokenLimit ?? item.input_token_limit
    if (typeof contextWindow === 'number' && Number.isSafeInteger(contextWindow) && contextWindow > 0 && contextWindow <= MAX_TOKENS_LIMIT) model.contextWindow = contextWindow
    const maxTokens = item.max_tokens ?? item.max_output_tokens ?? item.outputTokenLimit ?? item.output_token_limit
    if (typeof maxTokens === 'number' && Number.isSafeInteger(maxTokens) && maxTokens > 0 && maxTokens <= MAX_TOKENS_LIMIT) model.maxTokens = maxTokens
    models.push(model)
  }
  if (!models.length) throw new Error('The endpoint returned an empty model list. Add models by hand instead.')
  return { models: models.slice(0, MAX_MODELS_PER_PROVIDER) }
}

export type { CustomProviderView, CustomProvidersSnapshot, CustomProviderSaveInput, CustomModelEntry }
