import { test, expect } from './fixtures/pages.fixture'

/**
 * Load Workout flow
 *
 * Opens the PublicWodPickerModal, searches for a workout,
 * selects it and verifies the form is pre-filled with the
 * correct title, format, and movements.
 *
 * Amanda seed data (supabase/seed.sql, workout-11):
 *   title:    "CrossFit - Amanda"
 *   format:   for_time
 *   movements:
 *     [0] Ring Muscle-up  — repScheme "9-7-5"
 *     [1] Squat Snatch    — repScheme "9-7-5"
 *
 * The "CrossFit - Amanda" test is enabled again: Amanda carries a for_time
 * payload, so selecting it renders movement rows, and WorkoutFormPage now
 * wraps its form in the app's <Form {...form}> provider, so MovementRow's
 * useFormContext() call resolves.
 *
 * The second test loads a public WOD WITHOUT a WOD format ("Full Body
 * Strength", supabase/seed.sql workout-01). Without a format no format
 * section — and therefore no movement row — is rendered, so that path works
 * today and stays covered.
 */
test.describe('Load Workout from public library', () => {
  test('loads CrossFit - Amanda and pre-fills the form', async ({ workoutFormPage, page }) => {
    await workoutFormPage.gotoNew()

    // Open the picker modal
    const modal = await workoutFormPage.openLoadWorkoutModal()

    // Search and select Amanda
    await modal.search('Amanda')
    await modal.selectWod('CrossFit - Amanda')

    // --- Basic fields ---
    await expect(workoutFormPage.titleInput).toHaveValue('CrossFit - Amanda')

    // WodFormatSelector is a native <select> with aria-label="WOD Format"
    const formatSelect = page.getByLabel('WOD Format')
    await expect(formatSelect).toHaveValue('for_time')

    // --- Movements (rendered inside ForTimeFormSection) ---
    // Movement rows have data-testid="movement-row-{index}"
    const row0 = page.getByTestId('movement-row-0')
    const row1 = page.getByTestId('movement-row-1')

    // Wait for both rows to appear (they are rendered after form.reset)
    await expect(row0).toBeVisible()
    await expect(row1).toBeVisible()

    // Exercise names are shown in the ExercisePicker text input (aria-label="Exercise")
    // The ExercisePicker resolves the UUID → name via API call; wait for it.
    await expect(row0.getByLabel('Exercise')).toHaveValue(/ring muscle.up/i, { timeout: 10_000 })
    await expect(row1.getByLabel('Exercise')).toHaveValue(/squat snatch/i, { timeout: 10_000 })

    // Rep scheme labels: "Rep Scheme (optional, e.g. 9-7-5)"
    await expect(row0.getByLabel(/rep scheme/i)).toHaveValue('9-7-5')
    await expect(row1.getByLabel(/rep scheme/i)).toHaveValue('9-7-5')

    // Save — should navigate to /workouts on success
    await workoutFormPage.saveAndExpectSuccess()
  })

  test('can select a different workout from the modal', async ({ workoutFormPage, page }) => {
    await workoutFormPage.gotoNew()

    const modal = await workoutFormPage.openLoadWorkoutModal()
    await modal.search('Full Body Strength')
    await modal.selectWod('Full Body Strength')

    // The selected WOD pre-fills the form (WorkoutFormPage.handlePublicWodSelect)
    await expect(workoutFormPage.titleInput).toHaveValue('Full Body Strength')
    await expect(workoutFormPage.wodTextInput).toHaveValue(/comprehensive full-body workout/i)
    await expect(workoutFormPage.durationInput).toHaveValue('45')

    // "Full Body Strength" has no WOD format, so no format section is rendered
    // and the WOD Format select keeps its empty option.
    await expect(workoutFormPage.wodFormatSelect).toHaveValue('')
    await expect(page.getByTestId('wod-form-section-for-time-payload')).toHaveCount(0)
  })
})
