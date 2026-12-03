import { type Page, type Locator, expect } from '@playwright/test'

/**
 * The invitation acceptance page
 * (`src/features/auth/pages/AcceptInvitePage.tsx`).
 *
 * The page needs the invitation token in the URL: without it the app
 * redirects to the login page (AcceptInvitePage.tsx:51-56). On success it
 * navigates to the login page with `?activated=true`
 * (AcceptInvitePage.tsx:66).
 */
export class AcceptInvitePage {
  readonly page: Page
  readonly heading: Locator
  readonly passwordInput: Locator
  readonly passwordConfirmationInput: Locator
  readonly submitButton: Locator
  readonly errorAlert: Locator
  readonly warningStatus: Locator

  constructor(page: Page) {
    this.page = page
    // "Set Your Password" (AcceptInvitePage.tsx:84-85)
    this.heading = page.getByRole('heading', { name: 'Set Your Password' })
    // "Password" (AcceptInvitePage.tsx:92). Exact, so it does not also match
    // "Confirm Password" (AcceptInvitePage.tsx:105).
    this.passwordInput = page.getByLabel('Password', { exact: true })
    // "Confirm Password" (AcceptInvitePage.tsx:105)
    this.passwordConfirmationInput = page.getByLabel('Confirm Password')
    // "Activate Account", "Activating account…" while the call runs
    // (AcceptInvitePage.tsx:137-138)
    this.submitButton = page.getByRole('button', { name: /activate account/i })
    // role="alert" (AcceptInvitePage.tsx:129)
    this.errorAlert = page.getByRole('alert')
    // role="status" (AcceptInvitePage.tsx:118)
    this.warningStatus = page.getByRole('status')
  }

  async goto(token: string) {
    await this.page.goto(`/accept-invite?token=${token}`)
    await expect(this.heading).toBeVisible()
  }

  async acceptInvite(password: string, passwordConfirmation = password) {
    await this.passwordInput.fill(password)
    await this.passwordConfirmationInput.fill(passwordConfirmation)
    await this.submitButton.click()
  }

  /**
   * Accepts the invitation and waits for the outcome of the flow: the app
   * navigates to the login page with `?activated=true` (AcceptInvitePage.tsx:66).
   */
  async acceptInviteAndWait(password: string, passwordConfirmation = password) {
    await this.acceptInvite(password, passwordConfirmation)
    await expect(this.page).toHaveURL(/\/login\?activated=true/)
  }

  async expectError(message: string | RegExp) {
    await expect(this.errorAlert).toContainText(message)
  }

  async expectWarning(message: string | RegExp) {
    await expect(this.warningStatus).toContainText(message)
  }
}
