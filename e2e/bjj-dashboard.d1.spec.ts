import { test, expect } from './fixtures/pages.fixture'
import type { Page } from '@playwright/test'

/**
 * BJJ Dashboard shell smoke (PR 5 / T5.17).
 *
 * Asserts the route renders end-to-end with one real widget and the
 * 4 stubbed widgets, the time filter is interactive, and the AppShell
 * nav exposes the BJJ Dashboard entry.
 *
 * Prereqs (matches the global Playwright setup):
 *   supabase start && supabase db reset && bash scripts/seed-users.sh
 *
 * Notes:
 *  - This is a SMOKE test, not a full data assertion. It does not seed
 *    confirmed rolls; the empty-state copy covers that case (REQ-BD5).
 *  - If the user has prior workouts, the LastTechniques widget renders
 *    rows — either is acceptable for a smoke test.
 *  - The dashboard renders a skeleton while the RPC is pending
 *    (src/features/bjj/dashboard/components/DashboardSkeleton.tsx:46). The
 *    skeleton cards carry the same `.widget` class as the real grid, so
 *    every assertion here waits for the real grid first.
 *  - The 5th widget (Roll Flow) is admin-only
 *    (src/features/bjj/dashboard/pages/BJJDashboardPage.tsx:136). This
 *    project runs as an athlete and no admin storage state exists yet, so
 *    the admin-only assertions are quarantined with `test.skip`.
 */

/**
 * Wait for the real widget grid.
 *
 * The loading skeleton renders five `.widget` cards without any heading
 * (src/features/bjj/dashboard/components/DashboardSkeleton.tsx:29-40), so the
 * widget count and the widget contents are only meaningful once the real
 * grid has rendered.
 */
async function waitForDashboardGrid(page: Page) {
  await expect(
    page.getByRole('heading', { name: 'Recently practiced techniques', level: 2 }),
  ).toBeVisible()
}

test.describe('BJJ Dashboard shell (PR 5)', () => {
  test('renders the dashboard page with header, filter, and the athlete widgets', async ({
    page,
  }) => {
    await page.goto('/bjj/dashboard')
    await waitForDashboardGrid(page)

    await expect(
      page.getByRole('heading', { level: 1, name: /bjj evolution dashboard/i }),
    ).toBeVisible()

    // Time filter has all 4 presets. They are TABS labelled "7 days" …
    // "10 rolls" (src/features/bjj/dashboard/components/DashboardTimeFilter.tsx:60-72,
    // src/features/bjj/dashboard/components/DashboardTimeFilter.constants.ts:23-28).
    await expect(page.getByRole('tab', { name: '7 days' })).toBeVisible()
    await expect(page.getByRole('tab', { name: '30 days' })).toBeVisible()
    await expect(page.getByRole('tab', { name: '90 days' })).toBeVisible()
    await expect(page.getByRole('tab', { name: '10 rolls' })).toBeVisible()

    // An athlete sees 4 widget cards. The 5th one (Roll Flow) is admin-only
    // (src/features/bjj/dashboard/pages/BJJDashboardPage.tsx:136).
    const widgets = page.locator('.widget')
    await expect(widgets).toHaveCount(4)

    // The 4 athlete widget headings, as the app spells them
    // (src/features/bjj/dashboard/copy/dashboard-copy.ts:31-45).
    await expect(
      page.getByRole('heading', { name: 'Recently practiced techniques', level: 2 }),
    ).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Technique types', level: 2 })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Role balance', level: 2 })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Roll outcomes', level: 2 })).toBeVisible()

    // Footer carries the live-data stamp
    await expect(page.getByText(/last updated/i)).toBeVisible()

    // ── Quarantined: the admin-only 5th widget ────────────────────────────
    // An admin sees a 5th widget card (Roll Flow). No admin storage state
    // exists yet, so this assertion is skipped. It comes back with the
    // `admin` Playwright project.
    test.skip(
      true,
      'Admin-only widget grid: needs an admin session. No admin storage state exists yet (the `admin` Playwright project lands with the auth specs).',
    )
    await expect(widgets).toHaveCount(5)
  })

  test('AppShell nav exposes the BJJ Dashboard entry', async ({ page }) => {
    await page.goto('/workouts')
    const link = page.getByRole('link', { name: /bjj dashboard/i }).first()
    await expect(link).toBeVisible()
    await link.click()
    await expect(page).toHaveURL(/\/bjj\/dashboard$/)
  })

  test('switching the time window updates the active preset', async ({ page }) => {
    await page.goto('/bjj/dashboard')
    await waitForDashboardGrid(page)

    // 30 days is the default
    // (src/features/bjj/dashboard/components/DashboardTimeFilter.constants.ts:20)
    await expect(page.getByRole('tab', { name: '30 days' })).toHaveAttribute('aria-pressed', 'true')

    // Click 7 days
    await page.getByRole('tab', { name: '7 days' }).click()
    await expect(page.getByRole('tab', { name: '7 days' })).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByRole('tab', { name: '30 days' })).toHaveAttribute(
      'aria-pressed',
      'false',
    )
  })
})

/**
 * BJJ Dashboard — Technique Types widget (PR 6a / T6a.5).
 *
 * Asserts the second widget (Technique Types, REQ-BD4 row 1, span-3)
 * is wired into the grid and renders either the donut chart (when the
 * user has confirmed rolls) or the empty-state copy (brand-new account).
 * If a legend row is visible, clicking it MUST navigate to the
 * progression page with the `?category={key}` query param (REQ-BD6).
 */
test.describe('BJJ Dashboard — Technique Types widget (PR 6a)', () => {
  test('renders the Technique Types widget heading on the dashboard', async ({ page }) => {
    await page.goto('/bjj/dashboard')
    await waitForDashboardGrid(page)

    // Heading is in the second widget card (the first is Last Techniques).
    // Use a scoped locator to disambiguate from the page H1.
    const techniqueTypesHeading = page.locator('.widget', {
      has: page.getByRole('heading', { name: 'Technique types', level: 2 }),
    })
    await expect(techniqueTypesHeading).toBeVisible()
  })

  test('renders either the donut chart or the empty-state copy', async ({ page }) => {
    await page.goto('/bjj/dashboard')
    await waitForDashboardGrid(page)

    const techniqueTypesWidget = page.locator('.widget', {
      has: page.getByRole('heading', { name: 'Technique types', level: 2 }),
    })

    // The donut is present when segments exist (cumulative technique distribution).
    // Otherwise the empty-state copy renders. Either is acceptable per the
    // smoke-test contract (REQ-BD5).
    const donut = techniqueTypesWidget.locator('.donut')
    const emptyCopy = techniqueTypesWidget.getByText(/log a bjj workout/i)

    const hasDonut = await donut.isVisible().catch(() => false)
    const hasEmptyCopy = await emptyCopy.isVisible().catch(() => false)

    expect(hasDonut || hasEmptyCopy).toBe(true)
  })

  test('clicking a legend row navigates to /bjj/blue-belt-progression?category={key} (REQ-BD6)', async ({
    page,
  }) => {
    await page.goto('/bjj/dashboard')
    await waitForDashboardGrid(page)

    // Only meaningful if the donut is rendered (i.e. the user has data).
    // Otherwise skip — the smoke contract accepts either state.
    const firstLegendRow = page.locator('.widget .legend-row').first()
    const isVisible = await firstLegendRow.isVisible().catch(() => false)
    test.skip(!isVisible, 'No legend rows to click — user has no confirmed rolls in window')

    // The accessible name pattern is "{Category}, {pct}%", e.g.
    // "Submissions, 40%". Click the first one and verify navigation.
    await firstLegendRow.click()
    await expect(page).toHaveURL(/\/bjj\/blue-belt-progression\?category=[a-z_]+$/)
  })
})
