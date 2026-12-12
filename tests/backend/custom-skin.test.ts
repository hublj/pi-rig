import { describe, expect, it } from 'vitest'
import { approveCustomSkinPath, customSkinMime, isApprovedCustomSkinPath } from '../../electron/main/custom-skin'

describe('custom skin files', () => {
  it('maps supported image extensions to their mime type', () => {
    expect(customSkinMime('C:\\skins\\theme.JPG')).toBe('image/jpeg')
    expect(customSkinMime('/skins/theme.webp')).toBe('image/webp')
    expect(customSkinMime('/skins/theme.avif')).toBe('image/avif')
    expect(customSkinMime('/skins/theme.txt')).toBeNull()
  })

  it('only reads paths the picker or boot approved', () => {
    const path = 'C:\\skins\\approved.jpg'
    expect(isApprovedCustomSkinPath(path)).toBe(false)
    approveCustomSkinPath(path)
    expect(isApprovedCustomSkinPath(path)).toBe(true)
  })
})
