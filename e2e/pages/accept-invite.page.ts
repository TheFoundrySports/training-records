import { type Page, type Locator, expect } from '@playwright/test'

/**
 * How long the waits of this page object give the app.
 *
 * The page calls the `accept-invite` Edge Function through the local edge
 * runtime, and the app resolves the role of the new account from the
 * database with a BOUNDED lookup (5s, then one retry:
 * src/features/auth/AuthContext.tsx:39, :139-160). The waits are therefore
 * longer than the default: what is under test is the outcome of the flow,
 * not how fast the local stack answers.
 */
const WAIT_TIMEOUT = 30_000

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
    await expect(this.heading).toBeVisible({ timeout: WAIT_TIMEOUT })
  }

  /**
   * Opens the invitation URL the admin page showed.
   *
   * The URL the app shows carries the APP_URL the edge functions run with
   * (`supabase/functions/create-invite/index.ts:139`): in the local stack
   * that is the app on another port, which is not the origin this run
   * serves. The token identifies the invitation, so the path and the query of
   * the URL the app showed are opened on the origin of this run.
   */
  async openInvitation(invitationUrl: string) {
    const url = new URL(invitationUrl)
    const token = url.searchParams.get('token')
    if (!token) {
      throw new Error(`The invitation URL carries no token: ${invitationUrl}`)
    }
    await this.page.goto(`${url.pathname}?token=${encodeURIComponent(token)}`)
    await expect(this.heading).toBeVisible({ timeout: WAIT_TIMEOUT })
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
    await expect(this.page).toHaveURL(/\/login\?activated=true/, { timeout: WAIT_TIMEOUT })
  }

  async expectError(message: string | RegExp) {
    await expect(this.errorAlert).toContainText(message)
  }

  async expectWarning(message: string | RegExp) {
    await expect(this.warningStatus).toContainText(message)
  }
}
