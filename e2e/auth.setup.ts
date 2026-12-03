import { test as setup, expect } from '@playwright/test'
import path from 'path'

/**
 * Auth setup — runs once before the test suite.
 *
 * One storage state per role:
 *   - athlete1 → .auth/athlete.json, loaded by the "chromium" project
 *   - admin    → .auth/admin.json,    loaded by the "admin" project
 *
 * The role is not read from the token: the app resolves it from the database
 * (public.current_user_role()), so the admin session is the only one that
 * sees the admin-only parts of the app — the fifth BJJ dashboard widget,
 * for one.
 */

const authFile = path.join('.auth', 'athlete.json')
const adminAuthFile = path.join('.auth', 'admin.json')

setup('authenticate as athlete1', async ({ page }) => {
  await page.goto('/login')

  await page.getByLabel('Email').fill('athlete1@example.com')
  await page.getByLabel('Password').fill('Password123!')
  await page.getByRole('button', { name: /sign in/i }).click()

  // Wait until we're on the workouts list — confirms auth succeeded
  await expect(page).toHaveURL('/workouts')
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()

  await page.context().storageState({ path: authFile })
})

setup('authenticate as admin', async ({ page }) => {
  await page.goto('/login')

  await page.getByLabel('Email').fill('admin@example.com')
  await page.getByLabel('Password').fill('Password123!')
  await page.getByRole('button', { name: /sign in/i }).click()

  // Wait until we're on the workouts list — confirms auth succeeded
  await expect(page).toHaveURL('/workouts')
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()

  await page.context().storageState({ path: adminAuthFile })
})
