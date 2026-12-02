import path from 'path'
import { type Page } from '@playwright/test'
import { test, expect } from './fixtures/pages.fixture'

/**
 * Garmin import E2E tests.
 *
 * These tests mock the Supabase Edge Function endpoints so they don't
 * require a running garmin-import or training-evaluation function.
 *
 * Prerequisites:
 *   supabase db reset && bash scripts/seed-users.sh
 *
 * The mocked endpoints return canned responses that exercise the UI
 * state machine (import → metrics panel → evaluation card).
 *
 * The shapes below follow the app, not the other way round:
 *   - the import edge function answers ImportResult, which is camelCase
 *     (`garminActivityId`, src/features/garmin/garmin.types.ts:39-42);
 *   - the `garmin_activities` table is read with snake_case columns and one
 *     column per HR zone (`hr_zone_1_seconds` .. `hr_zone_5_seconds`,
 *     src/features/garmin/hooks/useGarminActivity.ts:17-21);
 *   - the `training_evaluations` table is read with snake_case columns
 *     (src/features/garmin/hooks/useTrainingEvaluation.ts:5-14).
 */

const FIT_FIXTURE = path.join(import.meta.dirname, 'fixtures', 'activity.fit')

const ACTIVITY_ID = 'test-activity-id-001'

// Canned import response (matches ImportResult shape)
const IMPORT_RESPONSE = {
  garminActivityId: ACTIVITY_ID,
  metrics: {
    elapsedTimeSeconds: 3600,
    avgHeartRate: 145,
    maxHeartRate: 178,
    trainingLoad: 120,
    recoveryTimeHours: 24,
    calories: 650,
    vo2max: null,
    hrZone1Seconds: 600,
    hrZone2Seconds: 900,
    hrZone3Seconds: 1200,
    hrZone4Seconds: 600,
    hrZone5Seconds: 300,
  },
}

// The garmin_activities row as PostgREST returns it — one column per HR zone
const ACTIVITY_ROW = {
  id: ACTIVITY_ID,
  workout_id: 'workout-for-test',
  user_id: 'user-001',
  file_path: 'user-001/workout/ts.fit',
  elapsed_time_seconds: 3600,
  avg_heart_rate: 145,
  max_heart_rate: 178,
  training_load: 120,
  recovery_time_hours: 24,
  calories: 650,
  vo2max: null,
  hr_zone_1_seconds: 600,
  hr_zone_2_seconds: 900,
  hr_zone_3_seconds: 1200,
  hr_zone_4_seconds: 600,
  hr_zone_5_seconds: 300,
  created_at: '2026-01-01T00:00:00.000Z',
  updated_at: '2026-01-01T00:00:00.000Z',
}

// Canned evaluation response (matches TrainingEvaluation shape from DB)
const EVALUATION_RESPONSE = {
  evaluation: {
    id: 'eval-id-001',
    summary: 'Good aerobic session with balanced HR zone distribution.',
    readiness_level: 'good',
    next_session_suggestion: 'Plan a moderate aerobic session in 24 hours.',
    adaptation_warning: null,
  },
}

// The stored training_evaluations row
const EVALUATION_ROW = {
  id: EVALUATION_RESPONSE.evaluation.id,
  garmin_activity_id: ACTIVITY_ID,
  user_id: 'user-001',
  summary: EVALUATION_RESPONSE.evaluation.summary,
  readiness_level: EVALUATION_RESPONSE.evaluation.readiness_level,
  next_session_suggestion: EVALUATION_RESPONSE.evaluation.next_session_suggestion,
  adaptation_warning: null,
  created_at: '2026-01-01T00:00:00.000Z',
}

/**
 * Mocks the two edge functions and the two tables the detail page reads.
 *
 * In production the import edge function is what writes the activity row, so
 * the mocked `garmin_activities` read only starts answering once the import
 * function has been called. That is what makes "the metrics panel appears
 * after the import" an assertion instead of a tautology.
 */
async function mockGarminBackend(page: Page) {
  const state = {
    imported: false,
    importCalls: 0,
    evaluationCalls: [] as unknown[],
  }

  await page.route('**/functions/v1/garmin-import', async (route) => {
    state.imported = true
    state.importCalls += 1
    await route.fulfill({
      status: 201,
      contentType: 'application/json',
      body: JSON.stringify(IMPORT_RESPONSE),
    })
  })

  await page.route('**/functions/v1/training-evaluation', async (route) => {
    const body = route.request().postData()
    state.evaluationCalls.push(body ? JSON.parse(body) : null)
    await route.fulfill({
      status: 201,
      contentType: 'application/json',
      body: JSON.stringify(EVALUATION_RESPONSE),
    })
  })

  // Also mock the garmin_activities DB read that happens after import
  // (useGarminActivity query refetch)
  await page.route('**/rest/v1/garmin_activities*', async (route) => {
    if (!state.imported) {
      // Nothing imported yet — PostgREST answers maybeSingle() with null
      await route.fulfill({ status: 200, contentType: 'application/json', body: 'null' })
      return
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(ACTIVITY_ROW),
    })
  })

  // Also mock the training_evaluations DB read
  await page.route('**/rest/v1/training_evaluations*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(EVALUATION_ROW),
    })
  })

  return state
}

test.describe('Garmin import: full upload flow', () => {
  test('upload .fit file → metrics panel appears → evaluation card loads', async ({
    page,
    workoutsPage,
    workoutFormPage,
    garminImportPage,
  }) => {
    // ── Setup: mock Edge Function endpoints ──────────────────────────────────
    const backend = await mockGarminBackend(page)

    // ── Step 1: Create a workout to use ─────────────────────────────────────
    await workoutsPage.goto()
    await workoutsPage.clickLogWorkout()
    await workoutsPage.selectCrossFitWorkoutType()

    const workoutTitle = `Garmin E2E Test ${Date.now()}`
    await workoutFormPage.fillTitle(workoutTitle)
    await workoutFormPage.fillDate('2026-04-10T09:00')
    await workoutFormPage.fillDuration(60)
    await workoutFormPage.saveAndExpectSuccess()

    // Navigate to the created workout detail page
    await workoutsPage.openWorkoutByTitle(workoutTitle)
    await expect(page).toHaveURL(/\/workouts\/[\w-]+$/)

    // ── Step 2: No Garmin activity on this workout yet ──────────────────────
    await garminImportPage.expectMetricsPanelNotVisible()
    await expect(garminImportPage.importButton).toBeVisible()

    // ── Step 3: Click "Import Garmin Data" ───────────────────────────────────
    await garminImportPage.clickImport()
    await expect(page.getByRole('dialog')).toBeVisible()

    // ── Step 4: Upload the .fit fixture file ─────────────────────────────────
    await garminImportPage.uploadFitFile(FIT_FIXTURE)

    // ── Step 5: Confirm import ───────────────────────────────────────────────
    await garminImportPage.confirmImport()

    // Dialog should close after successful import
    await expect(page.getByRole('dialog')).not.toBeVisible({ timeout: 10_000 })

    // The import function ran once, and the chained evaluation was asked for
    // the activity id the import returned (ImportResult.garminActivityId).
    expect(backend.importCalls).toBe(1)
    expect(backend.evaluationCalls).toEqual([{ garmin_activity_id: ACTIVITY_ID }])

    // ── Step 6: Assert TrainingMetricsPanel became visible ───────────────────
    // The detail page reads garmin_activities when it mounts and the app does
    // not invalidate that query after an import, so the row the import just
    // wrote shows up on the next read of the page.
    await page.reload()
    await garminImportPage.expectMetricsPanelVisible()
    await expect(page.getByText('Garmin Metrics')).toBeVisible()
    await expect(page.getByText('145 bpm', { exact: true })).toBeVisible()
    await expect(page.getByText('178 bpm', { exact: true })).toBeVisible()
    await expect(page.getByText('120', { exact: true })).toBeVisible()
    await expect(page.getByText('24 hours', { exact: true })).toBeVisible()
    await expect(page.getByText('650 kcal', { exact: true })).toBeVisible()
    // The HR zones come from hr_zone_1_seconds .. hr_zone_5_seconds
    await expect(page.getByLabel('Zone 1: 10 min')).toBeVisible()
    await expect(page.getByText('60 min in zones')).toBeVisible()

    // ── Step 7: Assert AIEvaluationCard shows content ────────────────────────
    await garminImportPage.expectEvaluationCardVisible()
    await expect(page.getByText('AI Training Evaluation')).toBeVisible()
    await expect(page.getByText(EVALUATION_RESPONSE.evaluation.summary)).toBeVisible()
    await expect(
      page.getByText(EVALUATION_RESPONSE.evaluation.next_session_suggestion),
    ).toBeVisible()
  })
})

test.describe('Garmin import: re-import flow', () => {
  test('re-import shows replacement warning before proceeding', async ({
    page,
    workoutsPage,
    workoutFormPage,
    garminImportPage,
  }) => {
    // ── Setup: mock endpoints ────────────────────────────────────────────────
    const backend = await mockGarminBackend(page)

    // ── Step 1: Create a workout and do initial import ───────────────────────
    await workoutsPage.goto()
    await workoutsPage.clickLogWorkout()
    await workoutsPage.selectCrossFitWorkoutType()

    const workoutTitle = `Garmin ReImport E2E ${Date.now()}`
    await workoutFormPage.fillTitle(workoutTitle)
    await workoutFormPage.fillDate('2026-04-10T09:00')
    await workoutFormPage.fillDuration(60)
    await workoutFormPage.saveAndExpectSuccess()

    await workoutsPage.openWorkoutByTitle(workoutTitle)

    // No activity yet — the plain import button, no metrics panel
    await garminImportPage.expectMetricsPanelNotVisible()
    await expect(garminImportPage.importButton).toBeVisible()

    // Do first import to set up the "has existing data" state
    await garminImportPage.clickImport()
    await garminImportPage.uploadFitFile(FIT_FIXTURE)
    await garminImportPage.confirmImport()
    await expect(page.getByRole('dialog')).not.toBeVisible({ timeout: 10_000 })

    // The activity exists now, so the next read of the page shows it and
    // offers a re-import
    await page.reload()
    await garminImportPage.expectMetricsPanelVisible()
    await expect(garminImportPage.reImportButton).toBeVisible()

    // ── Step 2: Click "Re-import Garmin Data" ────────────────────────────────
    await garminImportPage.clickReImport()
    await expect(page.getByRole('dialog')).toBeVisible()

    // ── Step 3: Assert replacement warning is shown ──────────────────────────
    await garminImportPage.expectReplaceWarningVisible()

    // ── Step 4: Confirm re-import ────────────────────────────────────────────
    await garminImportPage.uploadFitFile(FIT_FIXTURE)
    await garminImportPage.confirmImport()

    await expect(page.getByRole('dialog')).not.toBeVisible({ timeout: 10_000 })

    // ── Step 5: Assert metrics panel still shows after re-import ────────────
    await garminImportPage.expectMetricsPanelVisible()
    await expect(page.getByText('Garmin Metrics')).toBeVisible()
    expect(backend.importCalls).toBe(2)
  })
})
