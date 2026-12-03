import { type Page, type Locator, expect } from '@playwright/test'

/**
 * How long the waits of this page object give the app.
 *
 * The app resolves the admin role from the database with a BOUNDED lookup
 * (5s, then one retry: src/features/auth/AuthContext.tsx:39, :139-160), and
 * every button on this page calls an Edge Function through the local edge
 * runtime. The waits are therefore longer than the default: what is under
 * test is the outcome of the flow, not how fast the local stack answers.
 */
const WAIT_TIMEOUT = 30_000

/**
 * The admin "Create User" page
 * (`src/features/admin/create-user/pages/CreateUserPage.tsx`).
 *
 * The page creates a user with a password ("Create User") or sends an
 * invitation ("Send Invite"); the second one shows the invitation URL when
 * the mail could not be sent (CreateUserPage.tsx:66-73, 137-150).
 */
export class AdminUsersPage {
  readonly page: Page
  readonly heading: Locator
  readonly emailInput: Locator
  readonly passwordInput: Locator
  readonly createUserButton: Locator
  readonly sendInviteButton: Locator
  readonly userCreatedMessage: Locator
  readonly inviteMessage: Locator
  readonly inviteUrlInput: Locator
  readonly errorAlert: Locator

  constructor(page: Page) {
    this.page = page
    // "Create User" (CreateUserPage.tsx:85)
    this.heading = page.getByRole('heading', { name: 'Create User' })
    // "Email" (CreateUserPage.tsx:96)
    this.emailInput = page.getByLabel('Email')
    // "Password" (CreateUserPage.tsx:110). Exact, so it does not also match
    // the password of another form on the page.
    this.passwordInput = page.getByLabel('Password', { exact: true })
    // "Create User", "Creating…" while the call runs (CreateUserPage.tsx:154-160)
    this.createUserButton = page.getByRole('button', { name: /create user/i })
    // "Send Invite", "Sending…" while the call runs (CreateUserPage.tsx:162-168)
    this.sendInviteButton = page.getByRole('button', { name: /send invite/i })
    // "User created successfully (ID: …)" (CreateUserPage.tsx:54)
    this.userCreatedMessage = page.getByText(/user created successfully/i)
    // "Invitation created, but the email could not be sent…" /
    // "Invitation sent successfully" (CreateUserPage.tsx:71-72)
    this.inviteMessage = page.getByText(/invitation (created|sent)/i)
    // "Invitation URL" (CreateUserPage.tsx:139)
    this.inviteUrlInput = page.getByLabel('Invitation URL')
    // role="alert" (CreateUserPage.tsx:126)
    this.errorAlert = page.getByRole('alert')
  }

  async goto() {
    await this.page.goto('/admin/create-user')
    await expect(this.heading).toBeVisible({ timeout: WAIT_TIMEOUT })
  }

  async createUser(email: string, password: string) {
    await this.emailInput.fill(email)
    await this.passwordInput.fill(password)
    await this.createUserButton.click()
  }

  /**
   * Creates the user and waits for the outcome of the flow: the success
   * message with the new user's id (CreateUserPage.tsx:57).
   */
  async createUserAndWait(email: string, password: string) {
    await this.createUser(email, password)
    await expect(this.userCreatedMessage).toBeVisible({ timeout: WAIT_TIMEOUT })
  }

  async sendInvite(email: string) {
    await this.emailInput.fill(email)
    await this.sendInviteButton.click()
  }

  /**
   * Sends the invitation and waits for the outcome of the flow: the
   * invitation URL is shown (CreateUserPage.tsx:137-147).
   */
  async sendInviteAndWait(email: string) {
    await this.sendInvite(email)
    await expect(this.inviteUrlInput).toBeVisible({ timeout: WAIT_TIMEOUT })
  }

  /** The invitation URL the page shows, for the invited user to open. */
  async invitationUrl(): Promise<string> {
    return (await this.inviteUrlInput.inputValue()).trim()
  }

  async expectError(message: string | RegExp) {
    await expect(this.errorAlert).toContainText(message)
  }

  /**
   * Asserts the app's own report of a failed send: the invitation was
   * created, the mail was not (CreateUserPage.tsx:71).
   */
  async expectInviteSendFailed() {
    await expect(this.inviteMessage).toHaveText(
      'Invitation created, but the email could not be sent. Share the URL below.',
      { timeout: WAIT_TIMEOUT },
    )
  }
}
