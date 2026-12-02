import { test, expect } from './fixtures/pages.fixture'

/**
 * BJJ Workout creation flow — T5.6
 *
 * Tests the full end-to-end flow: navigate to /bjj/new, fill out
 * the form, search for a technique, save, and verify the detail page.
 *
 * Runs authenticated as athlete1 (via .auth/athlete.json from auth.setup.ts).
 *
 * Prerequisites:
 *   supabase db reset && bash scripts/seed-users.sh
 *
 * App truth this spec pins:
 *  - The BJJ form lives at /bjj/new (src/app/router.tsx:79). The old
 *    /workouts/bjj/new route does not exist any more.
 *  - Its heading is "Log your BJJ workout"
 *    (src/features/bjj/pages/BJJWorkoutFormPage.tsx:206).
 *  - The action bar's submit button is "Save workout"
 *    (src/features/bjj/components/form/BJJFormActionBar.tsx:60) and it stays
 *    disabled until the whole form is valid
 *    (src/features/bjj/components/form/useBJJFormProgress.ts:126).
 *  - The create form opens prefilled with one example section that carries
 *    two rolls which are NOT confirmed yet
 *    (src/features/bjj/bjjWorkoutFormExamples.ts:12), so the rolls have to be
 *    confirmed in the "Roll review" card before the workout can be saved
 *    (src/features/bjj/components/form/BJJFormRollsCard.tsx:54).
 */

/** The BJJ workout form route (src/app/router.tsx:79). */
const BJJ_FORM_URL = '/bjj/new'

/** The form heading (src/features/bjj/pages/BJJWorkoutFormPage.tsx:206). */
const BJJ_FORM_HEADING = /log your bjj workout/i

test.describe('BJJ Workout creation flow', () => {
  test('athlete can navigate to BJJ workout form', async ({ page }) => {
    await page.goto(BJJ_FORM_URL)

    await expect(page.getByRole('heading', { name: BJJ_FORM_HEADING })).toBeVisible()
    await expect(page).toHaveURL(/\/bjj\/new$/)
  })

  test('creates a BJJ workout with one section and saves', async ({ page }) => {
    await page.goto(BJJ_FORM_URL)
    await expect(page.getByRole('heading', { name: BJJ_FORM_HEADING })).toBeVisible()

    const title = `E2E BJJ Workout ${Date.now()}`

    // Fill title
    await page.getByLabel('Title').fill(title)

    // Fill date
    await page.getByLabel(/date/i).fill('2026-04-05T10:00')

    // Fill duration. The create form is prefilled with 90 minutes
    // (src/features/bjj/bjjWorkoutFormExamples.ts:8), so the field is
    // overwritten with a different value instead of being cleared: clearing
    // it leaves the form state without a duration while the input still
    // shows the old one, and the action bar then reports
    // "Check the session duration." forever.
    const durationInput = page.getByLabel(/duration \(minutes\)/i)
    await durationInput.fill('75')

    // Fill section goal. The label is matched from the start: the sidebar
    // preferences card carries a switch labelled "Suggest AI enhance after
    // goal" (src/features/bjj/components/form/BJJFormPreferencesCard.tsx:11)
    // and a plain /goal/ match would hit both.
    await page.getByLabel(/^Goal/).fill('Guard passing drills')

    // The prefilled example section carries two rolls that are not confirmed
    // yet, so the save button stays disabled until they are
    // (src/features/bjj/components/form/useBJJFormProgress.ts:126).
    const saveButton = page.getByRole('button', { name: 'Save workout' })
    await expect(saveButton).toBeDisabled()

    await page.getByRole('button', { name: /confirm all/i }).click()

    // Every roll is confirmed, so the workout can be saved now
    await expect(saveButton).toBeEnabled()

    // Save
    await saveButton.click()

    // Should navigate to the workout detail page
    await expect(page).toHaveURL(/\/workouts\/[0-9a-f-]{36}$/)
    await expect(page.getByText(title)).toBeVisible()
  })

  test('blocks the save and names the missing goal when a section goal is empty', async ({
    page,
  }) => {
    await page.goto(BJJ_FORM_URL)
    await expect(page.getByRole('heading', { name: BJJ_FORM_HEADING })).toBeVisible()

    await page.getByLabel('Title').fill('Test Validation')
    // Leave the section goal empty
    await page.getByLabel(/^Goal/).fill('')

    // The form refuses to submit an incomplete session: the submit button is
    // disabled (src/features/bjj/components/form/BJJFormActionBar.tsx:58) and
    // the action bar names the field that is missing
    // (src/features/bjj/components/form/useBJJFormProgress.ts:97). The zod
    // message "Goal is required" (src/features/bjj/bjj.schema.ts:159) is not
    // reachable through the UI, because the submit button is disabled before
    // the form can be submitted.
    const saveButton = page.getByRole('button', { name: 'Save workout' })
    await expect(saveButton).toBeDisabled()
    await expect(
      page.getByRole('status').filter({ hasText: 'Each section needs a goal.' }),
    ).toBeVisible()

    // Stays on the form
    await expect(page).toHaveURL(/\/bjj\/new$/)
  })

  test('can add and remove a section', async ({ page }) => {
    await page.goto(BJJ_FORM_URL)
    await expect(page.getByRole('heading', { name: BJJ_FORM_HEADING })).toBeVisible()

    // Starts with 1 section
    // (src/features/bjj/components/BJJSectionEditor.tsx:165)
    const sectionHeading = (index: number) =>
      page.getByRole('heading', { name: `Section ${index}`, level: 3 })

    await expect(sectionHeading(1)).toBeVisible()
    await expect(sectionHeading(2)).not.toBeVisible()

    // Add a section
    await page.getByRole('button', { name: /\+ add section/i }).click()
    await expect(sectionHeading(2)).toBeVisible()

    // Remove button on section 1 should now be enabled (2 sections)
    const removeSection2 = page.getByRole('button', { name: /remove section 2/i })
    await expect(removeSection2).not.toBeDisabled()

    // Remove section 2
    await removeSection2.click()
    await expect(sectionHeading(2)).not.toBeVisible()
  })

  test('technique search shows results and selects technique', async ({ page }) => {
    await page.goto(BJJ_FORM_URL)
    await expect(page.getByRole('heading', { name: BJJ_FORM_HEADING })).toBeVisible()

    const searchInput = page.getByLabel('Search techniques')

    // Type in the technique search
    await searchInput.fill('guard')

    // The seeded reference data holds Guard techniques, so the combobox lists
    // them as options (src/features/bjj/components/TechniqueSearch.tsx:203).
    const firstResult = page.getByRole('option').filter({ hasText: /guard/i }).first()
    await expect(firstResult).toBeVisible()

    // Select it — the technique is linked to the section
    // (src/features/bjj/components/TechniqueSearch.tsx:103).
    await firstResult.click()
    await expect(page.getByLabel('Selected techniques')).toContainText(/guard/i)

    // The search box is cleared once a technique is picked
    await expect(searchInput).toHaveValue('')
  })
})
