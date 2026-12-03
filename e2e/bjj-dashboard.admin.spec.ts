import { test, expect } from './fixtures/pages.fixture'
import type { Page } from '@playwright/test'

/**
 * BJJ Dashboard — the admin-only assertions (T1).
 *
 * THIS SPEC RUNS AS AN ADMIN: the `admin` Playwright project loads the
 * storage state that `e2e/auth.setup.ts` writes for the seeded admin
 * (admin@example.com / Password123!), so the admin-only fifth widget — the
 * Roll Flow widget — is part of the grid here
 * (src/features/bjj/dashboard/pages/BJJDashboardPage.tsx:136-141).
 *
 * The four assertions below were quarantined with `test.skip` in the athlete
 * specs (`bjj-dashboard.d1.spec.ts` and `bjj-dashboard.d2.spec.ts`), which
 * run as an athlete and never see the Roll Flow widget. They moved here
 * unchanged: only the `test.skip` line and the quarantine comment are gone.
 *
 * Prereqs (matches the global Playwright setup):
 *   supabase start && supabase db reset && bash scripts/seed-users.sh
 *
 * Notes:
 *  - The dashboard renders a skeleton while the RPC is pending
 *    (src/features/bjj/dashboard/components/DashboardSkeleton.tsx:46). The
 *    skeleton cards carry the same `.widget` class as the real grid, so
 *    every assertion here waits for the real grid first.
 *  - The role comes from the database, so the admin-only widget lands after
 *    the session does — the wait below covers that.
 */

/**
 * Wait for the real widget grid, admin widget included.
 *
 * The loading skeleton renders five `.widget` cards without any heading
 * (src/features/bjj/dashboard/components/DashboardSkeleton.tsx:29-40), so the
 * widget count and the widget contents are only meaningful once the real
 * grid has rendered. The Roll Flow widget only renders once the role has
 * resolved from the database, which lands after the session.
 */
async function waitForDashboardGrid(page: Page) {
  await expect(
    page.getByRole('heading', { name: 'Recently practiced techniques', level: 2 }),
  ).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Flujo de rollos', level: 2 })).toBeVisible()
}

test.describe('BJJ Dashboard — the admin-only widget (T1)', () => {
  test('renders the dashboard page with the admin-only 5th widget', async ({ page }) => {
    await page.goto('/bjj/dashboard')
    await waitForDashboardGrid(page)

    // An admin sees a 5th widget card (Roll Flow)
    // (src/features/bjj/dashboard/pages/BJJDashboardPage.tsx:136-141).
    const widgets = page.locator('.widget')
    await expect(widgets).toHaveCount(5)
  })

  test('renders the admin-only Roll Flow heading in the REQ-BD4 grid', async ({ page }) => {
    await page.goto('/bjj/dashboard')
    await waitForDashboardGrid(page)

    await expect(page.getByRole('heading', { name: 'Flujo de rollos', level: 2 })).toBeVisible()
  })

  test('renders the RollFlow widget with either the flow rows or empty copy', async ({ page }) => {
    await page.goto('/bjj/dashboard')
    await waitForDashboardGrid(page)

    const widget = page.locator('.widget', {
      has: page.getByRole('heading', { name: 'Flujo de rollos', level: 2 }),
    })
    // The widget renders one `.flow-lane` row per top transition
    // (src/features/bjj/dashboard/components/RollFlowWidget.tsx:43-79), and
    // the lane rows live in the `.flow-body` block it renders next to the
    // `.flow-head` stage headers. The old `.flow` selector matched no
    // element in the app, so the "flow rows" branch was dead.
    const flowRow = widget.locator('.flow-lane').first()
    const emptyCopy = widget.getByText(/log a bjj workout/i)

    const hasFlow = await flowRow.isVisible().catch(() => false)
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

    const span6 = page.locator('.widget.span-6', {
      has: page.getByRole('heading', { name: 'Flujo de rollos', level: 2 }),
    })
    await expect(span6).toBeVisible()
  })
})
