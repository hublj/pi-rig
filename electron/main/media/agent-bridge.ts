import { requireRecord, requireString } from '../validation'
import { CapabilityBridge, type CapabilityClaim } from '../lib/capability-bridge'
import type { MediaService } from './service'

export interface MediaBridgeOptions {
  service: MediaService
  extensionPath: string
}

/**
 * Broker between the injected `image_generate` tool and the main-process
 * service. The key stays here; the child only ever receives this loopback URL
 * and a per-runtime token.
 */
export class MediaBridge extends CapabilityBridge {
  /** Image calls cost real money and take seconds; a handful per minute is the ceiling. */
  protected readonly rateLimit = 12
  protected readonly rateLimitError = 'Image generation rate limit hit; wait a moment before retrying'

  constructor(private readonly options: MediaBridgeOptions) { super() }

  protected environmentEntries(url: string, token: string): NodeJS.ProcessEnv {
    // The tool description tells the agent which protocol it is writing
    // provider-specific `extra` fields for, so it picks the right request shape.
    const target = this.options.service.target()
    return {
      PIRIG_MEDIA_URL: url,
      PIRIG_MEDIA_TOKEN: token,
      PIRIG_MEDIA_EXTENSION_PATH: this.options.extensionPath,
      ...(target
        ? { PIRIG_MEDIA_MODEL: target.model, PIRIG_MEDIA_PROTOCOL: target.endpoint.protocol }
        : {}),
    }
  }

  protected async dispatch(method: string, params: Record<string, unknown>, claim: CapabilityClaim): Promise<unknown> {
    if (method !== 'generate') throw new TypeError(`Unsupported media method ${method}`)
    const prompt = requireString(params.prompt, 'prompt', { min: 1, max: 4_000, trim: true })
    const size = params.size === undefined ? undefined : requireString(params.size, 'size', { max: 20, trim: true })
    const count = typeof params.count === 'number' && Number.isFinite(params.count) ? params.count : undefined
    const filename = params.filename === undefined ? undefined : requireString(params.filename, 'filename', { max: 64, trim: true })
    const extra = params.extra === undefined ? undefined : requireRecord(params.extra, 'extra')
    return this.options.service.generate({ prompt, size, count, filename, extra }, claim.cwd)
  }
}
