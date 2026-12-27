/**
 * OMP Rig image-generation tool.
 *
 * The endpoint list and the API key live in the desktop app's settings and key
 * store; this file only knows the loopback broker URL injected by the main
 * process. That keeps one picture of "which model draws" — the user's setting —
 * instead of every harness inventing its own.
 *
 * Schema builders come from the injected `pi.typebox` shim when the host
 * provides one (OMP); base pi injects no shim, so builders resolve from the
 * `typebox` package via the host's extension loader, matching the ask-user tool.
 */

interface OmpSchemaOptions {
  description?: string
  minLength?: number
  maxLength?: number
  minimum?: number
  maximum?: number
  additionalProperties?: boolean
}

interface OmpTypebox {
  Object(properties: Record<string, unknown>, options?: OmpSchemaOptions): unknown
  String(options?: OmpSchemaOptions): unknown
  Number(options?: OmpSchemaOptions): unknown
}

interface OmpToolResult {
  content: Array<{ type: 'text'; text: string }>
  details: Record<string, unknown>
}

interface OmpToolDefinition<Params> {
  name: string
  label: string
  description: string
  parameters: unknown
  executionMode: 'sequential'
  execute(
    toolCallId: string,
    params: Params,
    signal: AbortSignal | undefined,
    onUpdate: unknown,
    context: unknown,
  ): Promise<OmpToolResult>
}

export interface OmpExtensionApi {
  typebox?: { Type: OmpTypebox }
  registerTool<Params>(tool: OmpToolDefinition<Params>): void
}

interface ImageResult {
  path: string
  paths?: string[]
  model: string
  endpoint: string
  bytes: number
  size: string
}

const DEFAULT_TIMEOUT_MS = 200_000

async function importHostModule(specifier: string): Promise<Record<string, unknown> | undefined> {
  try {
    return (await import(specifier)) as Record<string, unknown>
  } catch {
    return undefined
  }
}

async function resolveHostTypebox(): Promise<OmpTypebox> {
  const hostType = (await importHostModule('typebox'))?.Type as OmpTypebox | undefined
  if (hostType) {
    return {
      Object: (properties, options) => hostType.Object(properties, options),
      String: (options) => hostType.String(options),
      Number: (options) => hostType.Number(options),
    }
  }
  return {
    Object: (properties, options) => ({ type: 'object', properties, required: Object.keys(properties), ...(options ?? {}) }),
    String: (options) => ({ type: 'string', ...(options ?? {}) }),
    Number: (options) => ({ type: 'number', ...(options ?? {}) }),
  }
}

export default function (pi: OmpExtensionApi): void | Promise<void> {
  const injected = pi.typebox?.Type
  if (injected) {
    registerTool(pi, injected)
    return
  }
  return resolveHostTypebox().then((hostType) => { registerTool(pi, hostType) })
}

function registerTool(pi: OmpExtensionApi, Type: OmpTypebox): void {
  const url = process.env.PIRIG_MEDIA_URL
  const token = process.env.PIRIG_MEDIA_TOKEN
  if (!url || !token) return

  const model = process.env.PIRIG_MEDIA_MODEL
  const protocol = process.env.PIRIG_MEDIA_PROTOCOL
  const configured = model && protocol ? ` Currently configured: model ${model}, protocol ${protocol}.` : ''

  pi.registerTool<{ prompt: string; size?: string; count?: number; filename?: string; extra?: Record<string, unknown> }>({
    name: 'pirig_image_generate',
    label: 'Generate image',
    description: [
      'Draw an image with the model the user picked in Settings → Image generation, and save it into this task\'s folder under pirig-images/.',
      'The returned text is an absolute file path; mention it in your answer so the user can open the file.',
      'Use this whenever the user asks for a picture, poster, illustration, mockup, or icon rather than describing one in words.',
      `Pass provider-specific request fields in extra instead of asking the user: for protocol openai-images, extra is merged into the /images/generations JSON body (e.g. { "watermark": false } to turn off a provider watermark, { "seed": 42 }, { "response_format": "url" }, or a provider-only size/resolution value); for protocol gemini, extra is merged into generationConfig (e.g. { "imageConfig": { "aspectRatio": "16:9", "imageSize": "2K" } }). Only model, prompt and n cannot be set in extra. Fields are forwarded untouched; if the provider rejects one, read its error and adjust.${configured}`,
    ].join(' '),
    parameters: Type.Object({
      prompt: Type.String({
        description: 'What to draw. Name the subject, style, lighting, composition, and any text that must appear verbatim.',
        minLength: 1,
        maxLength: 4_000,
      }),
      size: Type.String({ description: 'Optional canvas accepted by the configured provider, e.g. 1024x1024, 1536x1024, 1024x1536, 2048x2048, 2752x1536, 2K, 4K, or auto. Default 1024x1024.' }),
      count: Type.Number({ description: 'How many variants to draw, 1 to 4. Default 1.', minimum: 1, maximum: 4 }),
      extra: Type.Object({}, {
        description: 'Optional provider-specific JSON fields forwarded untouched, e.g. { "watermark": false } or { "seed": 42 }. Use the provider\'s own field names for the configured protocol. Do not put model, prompt or n here.',
        additionalProperties: true,
      }),
      filename: Type.String({ description: 'Optional file stem, letters and digits only. Default is a timestamp.' }),
    }),
    executionMode: 'sequential',
    async execute(_toolCallId, params, signal) {
      const extra = params.extra && typeof params.extra === 'object' && !Array.isArray(params.extra) ? params.extra : undefined
      const body = {
        method: 'generate',
        params: {
          prompt: params.prompt,
          ...(params.size ? { size: params.size } : {}),
          ...(typeof params.count === 'number' ? { count: params.count } : {}),
          ...(extra ? { extra } : {}),
          ...(params.filename ? { filename: params.filename } : {}),
        },
      }
      let response: Response
      try {
        response = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify(body),
          signal: signal ?? AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
        })
      } catch (error) {
        return failure(`Image generation request failed: ${message(error)}`)
      }
      const text = await response.text()
      let parsed: unknown
      try {
        parsed = JSON.parse(text)
      } catch {
        return failure(`Image generation returned a non-JSON reply: ${text.slice(0, 200)}`)
      }
      const record = parsed as { ok?: boolean; result?: ImageResult; error?: string }
      if (!record.ok || !record.result?.path) {
        return failure(record.error ? `Image generation failed: ${record.error}` : 'Image generation returned no file')
      }
      const image = record.result
      const paths = image.paths?.length ? image.paths : [image.path]
      const kilobytes = `${Math.round(image.bytes / 1024)} KB`
      const summary = paths.length > 1
        ? `Saved ${paths.length} ${image.size} images (${kilobytes} each) with ${image.model} from ${image.endpoint}:\n${paths.join('\n')}`
        : `Saved ${image.size} image (${kilobytes}) with ${image.model} from ${image.endpoint}:\n${image.path}`
      return {
        content: [{ type: 'text', text: summary }],
        details: { path: image.path, paths, model: image.model, endpoint: image.endpoint, size: image.size, bytes: image.bytes },
      }
    },
  })
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function failure(text: string): OmpToolResult {
  return { content: [{ type: 'text', text }], details: { ok: false } }
}
