import { describe, expect, it } from 'vitest'
import { customSkinPalette } from '../../src/lib/custom-skin'

function channels(hex: string): [number, number, number] {
  const value = hex.replace('#', '')
  return [0, 2, 4].map((offset) => Number.parseInt(value.slice(offset, offset + 2), 16)) as [
    number,
    number,
    number,
  ]
}

describe('custom skin palette', () => {
  it('carries the wallpaper hue into dark panels instead of collapsing to one cold grey', () => {
    const warm = customSkinPalette([120, 78, 52], [220, 150, 70], 'dark')
    const cool = customSkinPalette([52, 78, 120], [70, 150, 220], 'dark')
    const [warmRed, , warmBlue] = channels(warm.surface)
    const [coolRed, , coolBlue] = channels(cool.surface)
    expect(warmRed).toBeGreaterThan(warmBlue)
    expect(coolBlue).toBeGreaterThan(coolRed)
  })

  it('carries the hue into the subtle and sidebar layers too', () => {
    const warm = customSkinPalette([120, 78, 52], [220, 150, 70], 'dark')
    const [subtleRed, , subtleBlue] = channels(warm.subtle)
    const [sidebarRed, , sidebarBlue] = channels(warm.sidebar)
    expect(subtleRed).toBeGreaterThan(subtleBlue)
    expect(sidebarRed).toBeGreaterThan(sidebarBlue)
  })

  it('keeps dark panels light enough to read as frosted glass, not a slab', () => {
    const warm = customSkinPalette([120, 78, 52], [220, 150, 70], 'dark')
    const [red, green, blue] = channels(warm.surface)
    expect(Math.max(red, green, blue)).toBeLessThanOrEqual(100)
  })

  it('keeps light panels light', () => {
    const light = customSkinPalette([120, 78, 52], [220, 150, 70], 'light')
    const [red, green, blue] = channels(light.surface)
    expect(Math.min(red, green, blue)).toBeGreaterThan(200)
  })

  it('falls back to neutral grey when the wallpaper has no usable colour', () => {
    const palette = customSkinPalette([0, 0, 0], [220, 150, 70], 'dark')
    const [red, green, blue] = channels(palette.surface)
    expect(red).toBe(blue)
    expect(green).toBe(blue)
    expect(blue).toBe(96)
  })

  it('lifts hover and selection above the panel instead of below it', () => {
    const palette = customSkinPalette([120, 78, 52], [220, 150, 70], 'dark')
    const surface = channels(palette.surface)[2]
    expect(channels(palette.hover)[2]).toBeGreaterThan(surface)
    expect(channels(palette.selected)[2]).toBeGreaterThan(channels(palette.hover)[2])
  })
})