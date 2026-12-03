import { type Page, type Locator, expect } from '@playwright/test'

/**
 * The "Set New Password" page
 * (`src/features/auth/pages/ResetPasswordPage.tsx`).
 *
 * The page needs the reset token in the URL: without it the app redirects to
 * the login page (ResetPasswordPage.tsx:55-59). On success the form is
 * replaced by a status message and the app navigates to the login page with
 * `?reset=true` (ResetPasswordPage.tsx:33-35, 94-102).
 */
export class ResetPasswordPage {
  readonly page: Page
  readonly heading: Locator
  readonly passwordInput: Locator
  readonly passwordConfirmationInput: Locator
  readonly submitButton: Locator
  readonly successStatus: Locator
  readonly errorAlert: Locator
  readonly requirementsHeading: Locator

  /**
   * The outcome of the call is only known when the function answers. The
   * shared local edge runtime can take seconds under load - it kills an
   * isolate that overruns its CPU limit - so the answer is waited for with
   * more patience than the default five seconds. The assertion itself is not
   * softened: the exact outcome has to appear.
   */
  static readonly OUTCOME_TIMEOUT = 15_000

  constructor(page: Page) {
    this.page = page
    // "Set New Password" (ResetPasswordPage.tsx:89)
    this.heading = page.getByRole('heading', { name: 'Set New Password' })
    // "New Password" (ResetPasswordPage.tsx:105). Exact, so it does not also
    // match "Confirm Password" (ResetPasswordPage.tsx:135).
    this.passwordInput = page.getByLabel('New Password', { exact: true })
    // "Confirm Password" (ResetPasswordPage.tsx:135)
    this.passwordConfirmationInput = page.getByLabel('Confirm Password')
    // "Reset Password", "Resetting..." while the call runs
    // (ResetPasswordPage.tsx:163)
    this.submitButton = page.getByRole('button', { name: /reset password/i })
    // role="status" (ResetPasswordPage.tsx:96)
    this.successStatus = page.getByRole('status')
    // role="alert" (ResetPasswordPage.tsx:150)
    this.errorAlert = page.getByRole('alert')
    // "Password must include:" (ResetPasswordPage.tsx:117)
    this.requirementsHeading = page.getByText('Password must include:')
  }

  async goto(token: string) {
    // The token is the `hashed_token` of the generated recovery link. It is
    // encoded because the page reads it from the query string
    // (src/features/auth/pages/ResetPasswordPage.tsx:31).
    await this.page.goto(`/reset-password?token=${encodeURIComponent(token)}`)
    await expect(this.heading).toBeVisible()
  }

  async resetPassword(password: string, passwordConfirmation = password) {
    await this.passwordInput.fill(password)
    await this.passwordConfirmationInput.fill(passwordConfirmation)
    await this.submitButton.click()
  }

  /**
   * Sets the new password and waits for the outcome of the flow: the status
   * message replaces the form (ResetPasswordPage.tsx:94-102).
   */
  async resetPasswordAndWait(password: string, passwordConfirmation = password) {
    await this.resetPassword(password, passwordConfirmation)
    await expect(this.successStatus).toBeVisible({ timeout: ResetPasswordPage.OUTCOME_TIMEOUT })
  }

  async expectError(message: string | RegExp) {
    await expect(this.errorAlert).toContainText(message, {
      timeout: ResetPasswordPage.OUTCOME_TIMEOUT,
    })
  }
}
