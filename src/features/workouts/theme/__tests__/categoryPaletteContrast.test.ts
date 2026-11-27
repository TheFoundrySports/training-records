import { describe, it, expect } from 'vitest'
import { palettes } from '../material-tokens'
import { contrastRatio } from '@/test-utils/color-contrast'

const CATEGORIES = ['crossfit', 'functional', 'bjj'] as const
const MODES = ['light', 'dark'] as const

describe('workout category palette contrast', () => {
  for (const mode of MODES) {
    for (const category of CATEGORIES) {
      it(`${mode} ${category} label clears WCAG AA on its fill`, () => {
        const entry = palettes[mode][category]
        expect(contrastRatio(entry.main, entry.light)).toBeGreaterThanOrEqual(4.5)
      })

      it(`${mode} ${category} hover label clears WCAG AA on its hover fill`, () => {
        const entry = palettes[mode][category]
        expect(contrastRatio('#ffffff', entry.dark)).toBeGreaterThanOrEqual(4.5)
      })
    }
  }
})
