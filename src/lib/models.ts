import type { AgentModelDescriptor } from '@/types/api'

export function isUsableModel(model: AgentModelDescriptor): boolean {
  return model.enabled !== false && model.available
}

/** Prefer the remembered usable model, then the first usable catalog entry. */
export function preferredModel(models: readonly AgentModelDescriptor[] | undefined, rememberedKey: string): AgentModelDescriptor | undefined {
  return models?.find((model) => model.key === rememberedKey && isUsableModel(model))
    ?? models?.find(isUsableModel)
}

/**
 * Compact label for the composer's model trigger. Keeps the brand through the
 * first version token ("SenseNova 6.8 Flash" -> "SenseNova 6.8"), so variants
 * don't stretch the footer; the picker and the trigger title still show the
 * full name.
 */
export function compactModelName(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean)
  const versionIndex = words.findIndex((word) => /\d/.test(word))
  return versionIndex < 0 ? words.join(' ') : words.slice(0, versionIndex + 1).join(' ')
}
