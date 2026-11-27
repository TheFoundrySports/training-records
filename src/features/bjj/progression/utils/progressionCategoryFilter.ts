import { BJJ_CATEGORIES, type BJJCategory } from '@/features/bjj/bjj.schema'
import type { ProgressionSection } from '../types/belt-progression.types'

/**
 * URL query parameter that carries the active category filter on the
 * blue-belt progression page.
 *
 * The dashboard "Technique types" legend links to
 * `/bjj/blue-belt-progression?category=<key>`
 * (`src/features/bjj/dashboard/components/TechniqueTypeWidget.tsx`), so this
 * is the contract between both surfaces.
 */
export const PROGRESSION_CATEGORY_PARAM = 'category'

/**
 * Parse the raw `category` search param into a canonical BJJ category.
 *
 * Returns `null` for a missing, blank or unknown value. The caller then
 * renders the unfiltered list: an invalid URL never crashes and never
 * produces an empty view (issue #93, "handled gracefully").
 */
export function parseProgressionCategory(raw: string | null | undefined): BJJCategory | null {
  if (raw === null || raw === undefined) return null
  const normalized = raw.trim().toLowerCase()
  if (normalized.length === 0) return null
  return (BJJ_CATEGORIES as readonly string[]).includes(normalized)
    ? (normalized as BJJCategory)
    : null
}

/**
 * Narrow the static progression sections down to the items of `category`.
 *
 * - Items without a category belong to no category, so they are excluded
 *   while a filter is active.
 * - Sections that end up without items are dropped (this removes the
 *   informational "pilares" section, whose items carry no category).
 * - Without a filter the sections are returned untouched, so the unfiltered
 *   page renders exactly as before.
 */
export function filterProgressionSections(
  sections: ProgressionSection[],
  category: BJJCategory | null,
): ProgressionSection[] {
  if (!category) return sections
  return sections
    .map((section) => ({
      ...section,
      items: section.items.filter((item) => item.category === category),
    }))
    .filter((section) => section.items.length > 0)
}

/**
 * Build the search params for the "clear the filter" action: the `category`
 * param is dropped and every other param is preserved.
 */
export function withoutProgressionCategory(searchParams: URLSearchParams): URLSearchParams {
  const next = new URLSearchParams(searchParams)
  next.delete(PROGRESSION_CATEGORY_PARAM)
  return next
}
