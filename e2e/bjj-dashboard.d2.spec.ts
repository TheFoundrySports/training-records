import { test, expect } from './fixtures/pages.fixture'
import type { Page } from '@playwright/test'

/**
 * BJJ Dashboard — Phase D2 part 2 (PR 6b) smoke spec.
 *
 * Asserts the 3 new widgets (RoleBalance, Outcomes, RollFlow) are
 * wired into the page and render either their real content (when the
 * seeded user has confirmed rolls in the window) or the empty-state
 * copy (brand-new account). The "either/or" pattern matches the
 * PR 6a d1 spec — see `bjj-dashboard.d1.spec.ts`.
 *
 * The RoleBalance / Outcomes / RollFlow widget shells use the REQ-BD5
 * empty copy ("Log a BJJ workout and confirm rolls...") when their
 * data arrays are empty. The widget-specific element queries below
 * cover the "has-data" branch.
 *
 * Prereqs (matches the global Playwright setup):
 *   supabase start && supabase db reset && bash scripts/seed-users.sh
 *
 * Notes:
 *  - This is a SMOKE test, not a full data assertion. It does not seed
 *    25 workouts + 12 confirmed rolls (per T6b.8); the existing d1
 *    spec covers the seeded path in CI via the auth.setup harness.
 *  - Per PR 6a lessons: smoke tests assert on the WIDGET HEADING or
 *    the empty-copy text — both prove the shell mounted.
 *  - The dashboard renders a skeleton while the RPC is pending
 *    (src/features/bjj/dashboard/components/DashboardSkeleton.tsx:46). The
 *    skeleton cards carry the same `.widget` class as the real grid, so
 *    every assertion here waits for the real grid first.
 *  - The Roll Flow widget is admin-only
 *    (src/features/bjj/dashboard/pages/BJJDashboardPage.tsx:136): an athlete
 *    sees 4 widgets and no `span-6` cell. This project runs as an athlete
 *    and no admin storage state exists yet, so the admin-only assertions are
 *    quarantined with `test.skip`.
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

test.describe('BJJ Dashboard — PR 6b (RoleBalance + Outcomes + RollFlow)', () => {
  test('renders the athlete widget headings in the REQ-BD4 grid', async ({ page }) => {
    await page.goto('/bjj/dashboard')
    await waitForDashboardGrid(page)

    // The 4 headings an athlete sees, spelled as the app spells them
    // (src/features/bjj/dashboard/copy/dashboard-copy.ts:31-45).
    await expect(
      page.getByRole('heading', { name: 'Recently practiced techniques', level: 2 }),
    ).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Technique types', level: 2 })).toBeVisible()
    // PR 6b additions:
    await expect(page.getByRole('heading', { name: 'Role balance', level: 2 })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Roll outcomes', level: 2 })).toBeVisible()

    // ── Quarantined: the admin-only Roll Flow heading ─────────────────────
    // The 5th widget only renders for an admin
    // (src/features/bjj/dashboard/pages/BJJDashboardPage.tsx:136-141). No
    // admin storage state exists yet, so this assertion is skipped. It comes
    // back with the `admin` Playwright project.
    test.skip(
      true,
      'Admin-only widget: needs an admin session. No admin storage state exists yet (the `admin` Playwright project lands with the auth specs).',
    )
    await expect(page.getByRole('heading', { name: 'Flujo de rollos', level: 2 })).toBeVisible()
  })

  test('renders the RoleBalance widget with either the stacked bar or empty copy', async ({
    page,
  }) => {
    await page.goto('/bjj/dashboard')
    await waitForDashboardGrid(page)

    const widget = page.locator('.widget', {
      has: page.getByRole('heading', { name: 'Role balance', level: 2 }),
    })
    const stacked = widget.locator('.role-stacked')
    const emptyCopy = widget.getByText(/log a bjj workout/i)

    const hasStacked = await stacked.isVisible().catch(() => false)
    const hasEmptyCopy = await emptyCopy.isVisible().catch(() => false)
    expect(hasStacked || hasEmptyCopy).toBe(true)
  })

  test('renders the Outcomes widget with either the 2x2 grid or empty copy', async ({ page }) => {
    await page.goto('/bjj/dashboard')
    await waitForDashboardGrid(page)

    const widget = page.locator('.widget', {
      has: page.getByRole('heading', { name: 'Roll outcomes', level: 2 }),
    })
    const grid = widget.locator('.outcome-grid')
    const emptyCopy = widget.getByText(/log a bjj workout/i)

    const hasGrid = await grid.isVisible().catch(() => false)
    const hasEmptyCopy = await emptyCopy.isVisible().catch(() => false)
    expect(hasGrid || hasEmptyCopy).toBe(true)
  })

  test('renders the RollFlow widget with either the flow rows or empty copy', async ({ page }) => {
    // ── Quarantined: the admin-only Roll Flow widget ──────────────────────
    // The whole widget is admin-only
    // (src/features/bjj/dashboard/pages/BJJDashboardPage.tsx:136-141), so an
    // athlete never sees it. No admin storage state exists yet, so this test
    // is skipped as a whole. It comes back with the `admin` Playwright
    // project.
    test.skip(
      true,
      'Admin-only widget: needs an admin session. No admin storage state exists yet (the `admin` Playwright project lands with the auth specs).',
    )

    await page.goto('/bjj/dashboard')
    await waitForDashboardGrid(page)

    const widget = page.locator('.widget', {
      has: page.getByRole('heading', { name: 'Flujo de rollos', level: 2 }),
    })
    const flowList = widget.locator('.flow')
    const emptyCopy = widget.getByText(/log a bjj workout/i)

    const hasFlow = await flowList.isVisible().catch(() => false)
    const hasEmptyCopy = await emptyCopy.isVisible().catch(() => false)
    expect(hasFlow || hasEmptyCopy).toBe(true)
  })

  test('RoleBalance widget has span-2; Outcomes has span-4; RollFlow has span-6 (REQ-BD4)', async ({
    page,
  }) => {
    await page.goto('/bjj/dashboard')
    await waitForDashboardGrid(page)

    const span2 = page.locator('.widget.span-2', {
      has: page.getByRole('heading', { name: 'Role balance', level: 2 }),
    })
    const span4 = page.locator('.widget.span-4', {
      has: page.getByRole('heading', { name: 'Roll outcomes', level: 2 }),
    })

    await expect(span2).toBeVisible()
    await expect(span4).toBeVisible()

    // ── Quarantined: the admin-only span-6 cell ──────────────────────────
    // The `span-6` cell belongs to the Roll Flow widget, which only renders
    // for an admin (src/features/bjj/dashboard/pages/BJJDashboardPage.tsx:136-141).
    // No admin storage state exists yet, so this assertion is skipped. It
    // comes back with the `admin` Playwright project.
    test.skip(
      true,
      'Admin-only widget: needs an admin session. No admin storage state exists yet (the `admin` Playwright project lands with the auth specs).',
    )
    const span6 = page.locator('.widget.span-6', {
      has: page.getByRole('heading', { name: 'Flujo de rollos', level: 2 }),
    })
    await expect(span6).toBeVisible()
  })
})
