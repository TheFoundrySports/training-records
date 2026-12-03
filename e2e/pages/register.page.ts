import { type Page, type Locator, expect } from '@playwright/test'

/**
 * The public sign-up page (`src/features/auth/pages/RegisterPage.tsx`).
 *
 * The form creates the account through the `register-user` Edge Function
 * (`src/features/auth/hooks/useRegister.ts:15`) and the app navigates to the
 * login page with `?registered=true` when it succeeds
 * (`src/features/auth/pages/RegisterPage.tsx:55`).
 */
export class RegisterPage {
  readonly page: Page
  readonly heading: Locator
  readonly emailInput: Locator
  readonly passwordInput: Locator
  readonly passwordConfirmationInput: Locator
  readonly submitButton: Locator
  readonly errorAlert: Locator
  readonly inviteBanner: Locator
  /**
   * The link that opens the sign-up form. It lives on the login page
   * (`src/features/auth/LoginPage.tsx:88-95`) and is only rendered when the
   * `public-config` function says the registration is open, so it is the
   * entry point of the public sign-up flow.
   *
   * FIXED (2026-12-02): the link is rendered again. `usePublicConfig` used to
   * invoke the function without a method
   * (`src/features/auth/hooks/usePublicConfig.ts:14`), so the call was a POST,
   * and the function only answers GET
   * (`supabase/functions/public-config/index.ts:27-29`) — it answered 405, the
   * query failed and `registrationMode` stayed null, so the block that renders
   * the link (`src/features/auth/LoginPage.tsx:88-102`) never rendered. The
   * call now names `method: 'GET'`, and `e2e/register.spec.ts` asserts that
   * this link is visible on the login page and opens the sign-up form.
   */
  readonly registerLink: Locator

  constructor(page: Page) {
    this.page = page
    // "Create Account" (RegisterPage.tsx:71-72)
    this.heading = page.getByRole('heading', { name: 'Create Account' })
    // "Email" (RegisterPage.tsx:84)
    this.emailInput = page.getByLabel('Email')
    // "Password" (RegisterPage.tsx:95). Exact, so it does not also match
    // "Confirm Password" (RegisterPage.tsx:108).
    this.passwordInput = page.getByLabel('Password', { exact: true })
    // "Confirm Password" (RegisterPage.tsx:108)
    this.passwordConfirmationInput = page.getByLabel('Confirm Password')
    // "Create Account", "Creating account…" while the call runs
    // (RegisterPage.tsx:130-131)
    this.submitButton = page.getByRole('button', { name: /create account/i })
    // role="alert" (RegisterPage.tsx:122)
    this.errorAlert = page.getByRole('alert')
    // The invite banner (RegisterPage.tsx:82)
    this.inviteBanner = page.getByText('You have been invited to join. Create your account below.')
    // "Create one" (LoginPage.tsx:93)
    this.registerLink = page.getByRole('link', { name: 'Create one' })
  }

  async goto() {
    await this.page.goto('/register')
    await expect(this.heading).toBeVisible()
  }

  /**
   * Opens the sign-up form the way a visitor does: through the link the
   * login page shows.
   *
   * Blocked by the app defect documented on `registerLink`: the link is not
   * rendered today, so this times out.
   */
  async openFromLoginPage() {
    await this.registerLink.click()
    await expect(this.page).toHaveURL('/register')
    await expect(this.heading).toBeVisible()
  }

  async register(email: string, password: string, passwordConfirmation = password) {
    await this.emailInput.fill(email)
    await this.passwordInput.fill(password)
    await this.passwordConfirmationInput.fill(passwordConfirmation)
    await this.submitButton.click()
  }

  /**
   * Registers and waits for the outcome of the flow: the app navigates to the
   * login page with `?registered=true` (RegisterPage.tsx:55).
   */
  async registerAndWait(email: string, password: string, passwordConfirmation = password) {
    await this.register(email, password, passwordConfirmation)
    await expect(this.page).toHaveURL(/\/login\?registered=true/)
  }

  async expectError(message: string | RegExp) {
    await expect(this.errorAlert).toContainText(message)
  }
}
