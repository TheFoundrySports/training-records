/**
 * WCAG 2.x contrast helpers.
 *
 * Used by tests that assert a color combination clears the AA threshold
 * (4.5:1 for normal text). Accepts `#rrggbb` and `rgb(r, g, b)` so a value
 * read back from the DOM with `getComputedStyle` can be checked directly.
 */

/** Parses `#rgb`, `#rrggbb` or `rgb(r, g, b)` into `[r, g, b]` (0-255). */
function parseChannels(color: string): [number, number, number] {
  const value = color.trim()

  const rgbMatch = value.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i)
  if (rgbMatch) {
    return [Number(rgbMatch[1]), Number(rgbMatch[2]), Number(rgbMatch[3])]
  }

  const hex = value.replace('#', '')
  const expanded =
    hex.length === 3
      ? hex
          .split('')
          .map((char) => char + char)
          .join('')
      : hex

  if (!/^[0-9a-f]{6}$/i.test(expanded)) {
    throw new Error(`Unsupported color format: ${color}`)
  }

  return [0, 2, 4].map((offset) => parseInt(expanded.slice(offset, offset + 2), 16)) as [
    number,
    number,
    number,
  ]
}

/** WCAG 2.x relative luminance. */
export function relativeLuminance(color: string): number {
  const channels = parseChannels(color).map((channel) => channel / 255)
  const [r, g, b] = channels.map((channel) =>
    channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4,
  )
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/** WCAG 2.x contrast ratio between two colors (1:1 to 21:1). */
export function contrastRatio(foreground: string, background: string): number {
  const foregroundLuminance = relativeLuminance(foreground)
  const backgroundLuminance = relativeLuminance(background)
  const lighter = Math.max(foregroundLuminance, backgroundLuminance)
  const darker = Math.min(foregroundLuminance, backgroundLuminance)
  return (lighter + 0.05) / (darker + 0.05)
}
