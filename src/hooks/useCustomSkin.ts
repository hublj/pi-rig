import { useCallback, useEffect, useState } from 'react'
import type { CustomSkinImage, PiRigApi, ThemeMode } from '@/types/api'
import { analyzeCustomSkin, type CustomSkinAnalysis, type CustomSkinPalette } from '@/lib/custom-skin'

interface UseCustomSkinOptions {
  bridge: PiRigApi | null
  path: string
  theme: ThemeMode
  reportError(error: unknown): void
}

export interface CustomSkinState {
  image: CustomSkinImage | null
  analysis: CustomSkinAnalysis | null
  active: boolean
  loading: boolean
  refresh(): Promise<void>
}

const CUSTOM_VARIABLES = [
  '--canvas',
  '--sidebar',
  '--surface-subtle',
  '--surface-hover',
  '--surface-selected',
  '--surface-raised',
  '--text',
  '--text-secondary',
  '--text-tertiary',
  '--border',
  '--border-strong',
  '--accent',
  '--accent-soft',
  '--focus',
  '--region-sidebar-bg',
  '--region-main-bg',
  '--region-inspector-bg',
  '--region-titlebar-bg',
  '--app-shell-bg',
  '--app-skin-scrim',
  '--app-glass-blur',
] as const

function rgba(hex: string, alpha: number): string {
  const value = hex.replace('#', '')
  const full = value.length === 3 ? value.split('').map((part) => part + part).join('') : value
  const [r, g, b] = [0, 2, 4].map((offset) => Number.parseInt(full.slice(offset, offset + 2), 16))
  return `rgba(${r}, ${g}, ${b}, ${alpha})`
}

function nativeTheme(theme: ThemeMode): 'light' | 'dark' {
  if (theme !== 'system') return theme
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

function applyPalette(palette: CustomSkinPalette): void {
  const root = document.documentElement
  const values: Record<(typeof CUSTOM_VARIABLES)[number], string> = {
    '--canvas': palette.canvas,
    '--sidebar': palette.sidebar,
    '--surface-subtle': palette.subtle,
    '--surface-hover': palette.hover,
    '--surface-selected': palette.selected,
    '--surface-raised': palette.surface,
    '--text': palette.text,
    '--text-secondary': palette.textSecondary,
    '--text-tertiary': palette.textTertiary,
    '--border': palette.border,
    '--border-strong': palette.borderStrong,
    '--accent': palette.accent,
    '--accent-soft': palette.accentSoft,
    '--focus': palette.accent,
    // Region washes stay thin so the wallpaper reads through pages and panels;
    // the frost on bubbles and the composer keeps text legible at these alphas.
    '--region-sidebar-bg': rgba(palette.sidebar, 0.55),
    '--region-main-bg': rgba(palette.canvas, 0.42),
    '--region-inspector-bg': rgba(palette.canvas, 0.52),
    '--region-titlebar-bg': rgba(palette.canvas, 0.7),
    '--app-shell-bg': 'transparent',
    '--app-skin-scrim': `linear-gradient(180deg, ${rgba(palette.canvas, 0.08)}, ${rgba(palette.canvas, 0.34)})`,
    '--app-glass-blur': '18px',
  }
  for (const name of CUSTOM_VARIABLES) root.style.setProperty(name, values[name])
  root.dataset.skin = 'custom'
  root.dataset.theme = palette.base
  root.style.colorScheme = palette.base
}

function clearPalette(theme: ThemeMode): void {
  const root = document.documentElement
  for (const name of CUSTOM_VARIABLES) root.style.removeProperty(name)
  delete root.dataset.skin
  const resolved = nativeTheme(theme)
  root.dataset.theme = resolved
  root.style.colorScheme = ''
  void window.pirig?.app?.setTitleBarTheme?.(resolved)?.catch(() => undefined)
}

export function useCustomSkin({ bridge, path, theme, reportError }: UseCustomSkinOptions): CustomSkinState {
  const [image, setImage] = useState<CustomSkinImage | null>(null)
  const [analysis, setAnalysis] = useState<CustomSkinAnalysis | null>(null)
  const [loading, setLoading] = useState(false)

  const refresh = useCallback(async () => {
    if (!bridge || !path) {
      setImage(null)
      setAnalysis(null)
      return
    }
    setLoading(true)
    try {
      const next = await bridge.settings.readCustomSkin(path)
      if (!next) {
        setImage(null)
        setAnalysis(null)
        return
      }
      const nextAnalysis = await analyzeCustomSkin(next.dataUrl)
      setImage(next)
      setAnalysis(nextAnalysis)
    } catch (error) {
      setImage(null)
      setAnalysis(null)
      reportError(error)
    } finally {
      setLoading(false)
    }
  }, [bridge, path, reportError])

  useEffect(() => { void refresh() }, [refresh])

  useEffect(() => {
    if (!bridge?.settings.onCustomSkinChanged) return
    return bridge.settings.onCustomSkinChanged(() => { void refresh() })
  }, [bridge, refresh])

  useEffect(() => {
    if (!image || !analysis) {
      clearPalette(theme)
      return
    }
    applyPalette(analysis.palette)
    // Paint the native caption strip with the skin palette; otherwise Windows
    // keeps drawing it flat black (dark) or flat white (light). The panel colour
    // reads as the toolbar because the caption sits on top of it.
    void bridge?.app?.setTitleBarTheme?.(analysis.palette.base, {
      color: analysis.palette.surface,
      symbolColor: analysis.palette.text,
    })?.catch(() => undefined)
  }, [analysis, bridge, image, theme])

  useEffect(() => {
    if (image && analysis) return
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const sync = () => clearPalette(theme)
    media.addEventListener('change', sync)
    return () => media.removeEventListener('change', sync)
  }, [analysis, image, theme])

  return { image, analysis, active: Boolean(image && analysis), loading, refresh }
}
