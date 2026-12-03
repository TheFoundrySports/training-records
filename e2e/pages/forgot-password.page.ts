import { type Page, type Locator, expect } from '@playwright/test'

/**
 * The "Forgot Password" page
 * (`src/features/auth/pages/ForgotPasswordPage.tsx`).
 *
 * On success the form is replaced by a status message ("Check your email for
 * a reset link.", ForgotPasswordPage.tsx:55-61); on failure the page keeps
 * the form and shows the error (ForgotPasswordPage.tsx:83-92).
 */
export class ForgotPasswordPage {
  readonly page: Page
  readonly heading: Locator
  readonly emailInput: Locator
  readonly submitButton: Locator
  readonly successStatus: Locator
  readonly errorAlert: Locator
  readonly backToLoginLink: Locator

  /**
   * The outcome of the call is only known when the function answers. The
   * shared local edge runtime can take seconds under load - it kills an
   * isolate that overruns its CPU limit - so the answer is waited for with
   * more patience than the default five seconds. The assertion itself is not
   * softened: the exact message has to appear.
   */
  static readonly OUTCOME_TIMEOUT = 15_000

  constructor(page: Page) {
    this.page = page
    // "Forgot Password" (ForgotPasswordPage.tsx:46)
    this.heading = page.getByRole('heading', { name: 'Forgot Password' })
    // "Email" (ForgotPasswordPage.tsx:71)
    this.emailInput = page.getByLabel('Email')
    // "Send Reset Link", "Sending..." while the call runs
    // (ForgotPasswordPage.tsx:94)
    this.submitButton = page.getByRole('button', { name: /send reset link/i })
    // role="status" (ForgotPasswordPage.tsx:56)
    this.successStatus = page.getByRole('status')
    // role="alert" (ForgotPasswordPage.tsx:86)
    this.errorAlert = page.getByRole('alert')
    // "Back to login" (ForgotPasswordPage.tsx:64)
    this.backToLoginLink = page.getByRole('link', { name: 'Back to login' })
  }

  async goto() {
    await this.page.goto('/forgot-password')
    await expect(this.heading).toBeVisible()
  }

  async requestReset(email: string) {
    await this.emailInput.fill(email)
    await this.submitButton.click()
  }

  /**
   * Requests the reset and waits for the outcome of the flow: the status
   * message replaces the form (ForgotPasswordPage.tsx:55-61).
   */
  async requestResetAndWait(email: string) {
    await this.requestReset(email)
    await expect(this.successStatus).toBeVisible()
  }

  async expectError(message: string | RegExp) {
    await expect(this.errorAlert).toContainText(message, {
      timeout: ForgotPasswordPage.OUTCOME_TIMEOUT,
    })
  }
}
