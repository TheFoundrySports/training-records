import { test, expect } from './fixtures/pages.fixture'

/**
 * The admin invitation flow (T4) — the rule of S1:
 *
 *   "An invitation created by an admin can still be accepted when the mail
 *    cannot be sent: the page reports the failure and still shows the invite
 *    URL, and the invited user sets a password and lands as `athlete`."
 *
 * The rule behind it, from the issue that asked for it (#124):
 *
 *   "- [ ] A failed send does not lose the invitation: the admin still sees
 *    the URL and the invitation row stays."
 *
 * What the flow really does:
 *  - the admin opens the Create User page
 *    (`src/features/admin/create-user/pages/CreateUserPage.tsx`) and clicks
 *    "Send Invite" (CreateUserPage.tsx:162-169), which calls the
 *    `create-invite` Edge Function
 *    (`src/features/admin/create-user/hooks/useCreateInvite.ts:16-19`);
 *  - the function creates the invitation row FIRST and only then tries to
 *    send the mail through the `send-email` relay
 *    (`supabase/functions/create-invite/index.ts:125-133, 144-176`). The local
 *    stack has no mail provider key, so `send-email` answers 500
 *    (`supabase/functions/send-email/index.ts:43-47`) and the function
 *    answers `notification_sent: false`;
 *  - the page reports that failure and STILL shows the invitation URL
 *    (CreateUserPage.tsx:66-73, 137-150). That is the guarantee under test:
 *    a failed send does not lose the invitation;
 *  - the invited user opens the URL, which lands on the acceptance page
 *    (`src/features/auth/pages/AcceptInvitePage.tsx`), sets a password, and
 *    the app navigates to the login page with `?activated=true`
 *    (AcceptInvitePage.tsx:66);
 *  - the account's role is `athlete`: the database trigger writes it
 *    (`supabase/migrations/20260404223748_create_profiles.sql:16-28`) and the
 *    app resolves the role from the DATABASE, never from the token
 *    (`src/features/auth/AuthContext.tsx:49-74`).
 *
 * The invitation URL is read from the UI — the page shows it in the
 * "Invitation URL" field (CreateUserPage.tsx:139-146) — and never from a
 * database query.
 *
 * The mail really cannot be sent here: the local stack has no `RESEND_API_KEY`
 * (S4 of the plan: local Supabase stack only), so the failure path is the
 * only path this run can take.
 *
 * Re-runnable: the address is unique per run, so the invitation and the
 * account it creates never collide with the rows of an earlier run.
 */

const PASSWORD = 'Password123!'

/**
 * How long the waits of this spec give the app.
 *
 * The app resolves the role of a signed-in user from the database with a
 * BOUNDED lookup (5s, then one retry: src/features/auth/AuthContext.tsx:39,
 * :139-160), and the invitation travels through the local edge runtime. The
 * waits are therefore longer than the default: what is under test is the
 * outcome of the flow, not how fast the local stack answers.
 */
const WAIT_TIMEOUT = 30_000

/** A new address per run: the invitation and the account are real rows. */
function uniqueEmail(): string {
  return `e2e-invite-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.com`
}

test.describe('Admin: the invitation flow (T4)', () => {
  test('a failed send reports the failure and still shows the invitation URL', async ({
    adminUsersPage,
  }) => {
    // ── The admin creates the invitation ───────────────────────────────
    await adminUsersPage.goto()
    await adminUsersPage.sendInvite(uniqueEmail())

    // The page reports the failed send: the invitation was created, the mail
    // was not (CreateUserPage.tsx:71).
    await adminUsersPage.expectInviteSendFailed()
    // The call itself succeeded, so the page shows no error
    // (CreateUserPage.tsx:126).
    await expect(adminUsersPage.errorAlert).toHaveCount(0)

    // ── The invitation was not lost: the URL is on the page ────────────
    await expect(adminUsersPage.inviteUrlInput).toBeVisible()
    const invitationUrl = await adminUsersPage.invitationUrl()
    // An absolute link, not an empty field.
    expect(invitationUrl).toMatch(/^https?:\/\//)
    // It is the acceptance link: the acceptance path…
    const url = new URL(invitationUrl)
    expect(url.pathname).toBe('/accept-invite')
    // …and the token of the invitation.
    const token = url.searchParams.get('token')
    expect(token).not.toBeNull()
    expect(token).not.toBe('')
  })

  test('the invited user accepts the invitation and lands as an athlete', async ({
    page,
    adminUsersPage,
    acceptInvitePage,
    loginPage,
  }) => {
    const email = uniqueEmail()

    // ── The admin creates the invitation ───────────────────────────────
    await adminUsersPage.goto()
    await adminUsersPage.sendInvite(email)
    // The send failed and the page said so…
    await adminUsersPage.expectInviteSendFailed()
    // The call itself succeeded: the page shows no error
    // (CreateUserPage.tsx:126).
    await expect(adminUsersPage.errorAlert).toHaveCount(0)
    // …and the URL is still there, so the invitation is still usable.
    const invitationUrl = await adminUsersPage.invitationUrl()
    expect(invitationUrl).toMatch(/^https?:\/\//)

    // ── The invited user opens the URL the page showed ─────────────────
    await acceptInvitePage.openInvitation(invitationUrl)
    // The acceptance page is on screen (AcceptInvitePage.tsx:84-86).
    await expect(acceptInvitePage.heading).toHaveText('Set Your Password')

    // ── The invited user sets a password ───────────────────────────────
    await acceptInvitePage.acceptInviteAndWait(PASSWORD)
    // The app sends the invited user to the login page, with the flag that
    // says the account is active (AcceptInvitePage.tsx:66).
    await expect(page).toHaveURL(/\/login\?activated=true/, { timeout: WAIT_TIMEOUT })

    // ── The invited user logs in ───────────────────────────────────────
    await loginPage.login(email, PASSWORD)
    await expect(page).toHaveURL('/workouts', { timeout: WAIT_TIMEOUT })
    // The header shows the signed-in user's e-mail
    // (src/app/AppShell.tsx:79).
    await expect(page.getByText(email)).toBeVisible()

    // ── The account is an athlete ──────────────────────────────────────
    // The role comes from the database, so the app has resolved it by now:
    // /admin is not reachable, because AdminRoute sends a non-admin to "/"
    // (src/features/auth/AdminRoute.tsx:13-17) and the index route sends
    // "/" to /workouts (src/app/router.tsx:55-58). The redirect is the
    // proof that the role HAS resolved — and that it is not "admin".
    await page.goto('/admin')
    await expect(page).toHaveURL('/workouts', { timeout: WAIT_TIMEOUT })
    // The admin area never rendered: its own sidebar entry is absent
    // (src/features/admin/admin-shell/AdminShell.tsx:12).
    await expect(page.getByRole('link', { name: 'Create User' })).toHaveCount(0)
    // The app's admin navigation entry is absent for a non-admin
    // (src/app/AppShell.tsx:66-72).
    await expect(page.getByRole('link', { name: 'Admin' })).toHaveCount(0)
  })
})
