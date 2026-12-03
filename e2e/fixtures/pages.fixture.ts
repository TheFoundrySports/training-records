import { test as base } from '@playwright/test'
import { LoginPage } from '../pages/login.page'
import { WorkoutsPage } from '../pages/workouts.page'
import { WorkoutFormPage } from '../pages/workout-form.page'
import { WorkoutDetailPage } from '../pages/workout-detail.page'
import { GarminImportPage } from '../pages/garmin-import.page'
import { CalendarPage } from '../pages/calendar.page'
import { BeltProgressionPage } from '../pages/belt-progression.page'
import { RegisterPage } from '../pages/register.page'
import { AcceptInvitePage } from '../pages/accept-invite.page'
import { AdminUsersPage } from '../pages/admin-users.page'
import { ForgotPasswordPage } from '../pages/forgot-password.page'
import { ResetPasswordPage } from '../pages/reset-password.page'

type Pages = {
  loginPage: LoginPage
  workoutsPage: WorkoutsPage
  workoutFormPage: WorkoutFormPage
  workoutDetailPage: WorkoutDetailPage
  garminImportPage: GarminImportPage
  calendarPage: CalendarPage
  beltProgressionPage: BeltProgressionPage
  registerPage: RegisterPage
  acceptInvitePage: AcceptInvitePage
  adminUsersPage: AdminUsersPage
  forgotPasswordPage: ForgotPasswordPage
  resetPasswordPage: ResetPasswordPage
}

/**
 * Extended test with pre-instantiated Page Objects.
 * Import { test, expect } from this file instead of @playwright/test.
 */
export const test = base.extend<Pages>({
  loginPage: async ({ page }, use) => {
    await use(new LoginPage(page))
  },
  workoutsPage: async ({ page }, use) => {
    await use(new WorkoutsPage(page))
  },
  workoutFormPage: async ({ page }, use) => {
    await use(new WorkoutFormPage(page))
  },
  workoutDetailPage: async ({ page }, use) => {
    await use(new WorkoutDetailPage(page))
  },
  garminImportPage: async ({ page }, use) => {
    await use(new GarminImportPage(page))
  },
  calendarPage: async ({ page }, use) => {
    await use(new CalendarPage(page))
  },
  beltProgressionPage: async ({ page }, use) => {
    await use(new BeltProgressionPage(page))
  },
  registerPage: async ({ page }, use) => {
    await use(new RegisterPage(page))
  },
  acceptInvitePage: async ({ page }, use) => {
    await use(new AcceptInvitePage(page))
  },
  adminUsersPage: async ({ page }, use) => {
    await use(new AdminUsersPage(page))
  },
  forgotPasswordPage: async ({ page }, use) => {
    await use(new ForgotPasswordPage(page))
  },
  resetPasswordPage: async ({ page }, use) => {
    await use(new ResetPasswordPage(page))
  },
})

export { expect } from '@playwright/test'
