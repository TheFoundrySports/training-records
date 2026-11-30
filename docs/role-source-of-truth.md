# Role source of truth: three options and their consequences

Decision document for the `auth-rls-hardening` work. Read this before choosing
option A, B or C below.

## The problem in one paragraph

A user's role is stored in **two** places:

| Where | What it holds | Who reads it |
| --- | --- | --- |
| `auth.users.raw_user_meta_data.role` | `athlete` or `admin` | The browser. It is copied into the JWT, and `AuthContext` (`src/features/auth/AuthContext.tsx:43`) reads it from there. |
| `public.profiles.role` | `athlete` or `admin` | The server. Every Edge Function that checks for admin reads this column with the service role. |

They are written in two places too, and nothing forces them to agree. The
`update-user-role` function writes both, but `accept-invite` overwrites
`user_metadata` without spreading the existing keys, and until the RLS hole is
closed a user could edit `profiles.role` directly through the API and leave the
JWT claim saying something else. **Option A/B/C below are about how to stop that
class of bug, not about whether the escalation gets closed** — the escalation
is closed in all three, because it is fixed by the RLS work, which is in scope
regardless.

## What is already true (verified 2026-11-29 against the local stack)

- Registration creates the user through the `register-user` Edge Function with
  `email_confirm: true` and `user_metadata: { role: 'athlete' }`.
- The `on_auth_user_created` trigger creates `public.profiles` with
  `role = 'athlete'`.
- Login succeeds immediately; the JWT carries `user_metadata.role`.
- The client never updates `public.profiles` itself. Every profile write goes
  through a service-role Edge Function.
- An athlete can currently `PATCH` their own `profiles.role` to `admin`
  (HTTP 204). The Edge Functions authorize admins by reading that column, so
  this is a full admin takeover.

## Option A — The database decides, the token claim mirrors it

**What changes**

1. The RLS work removes the client's ability to write `profiles.role`
   (revoke `UPDATE`, drop the self-update policy). Only the service role can
   change it, through `update-user-role`.
2. `accept-invite` stops overwriting `user_metadata`; it spreads the existing
   metadata and only sets `role`.
3. `AuthContext` is **not** touched. The UI keeps reading the JWT claim.

**Consequences**

- The database is the only writable source of the role. The JWT claim becomes a
  cache of it, maintained by the single write path.
- **Zero extra requests.** No new query, no new hook, no change to the ~6
  components that call `useAuth().role`.
- A role change reaches the UI only when the target's access token refreshes.
  `jwt_expiry` is 3600s, so an admin who promotes someone may wait up to an
  hour (or until that person logs in again) before the admin menu appears.
  This is the current behaviour and it does not get worse.
- The divergence class survives in one narrow form: the token claim can be
  stale relative to the database. It can no longer be *wrong in the
  dangerous direction*, because the client cannot write the column at all.
- Smallest diff of the three: two Edge Function files plus the migration.

**Risk** — Low. The main risk is operational: a future writer that updates
`profiles.role` without touching the claim leaves the UI stale.

## Option B — The database decides everywhere, including the browser

**What changes**

1. Same RLS work as option A: the client cannot write `profiles.role`.
2. A new `public.current_user_role()` function (security definer, reads
   `profiles.role` for `auth.uid()`) is exposed as an RPC or through the
   existing `user_profiles` view.
3. `AuthContext` resolves the role from the database after the session is
   established, instead of from `user.user_metadata.role`. The JWT claim is no
   longer trusted for gating.
4. Every consumer of `useAuth().role` keeps the same interface, so the ~6
   components that gate on the role do not change.

**Consequences**

- **One source of truth for the whole system.** The server and the browser read
  the same column, so "is this user an admin" has exactly one answer.
- A role change becomes visible to the target user on their next refetch of the
  role (the lookup runs when the session is established and again when the
  window regains focus), instead of after up to an hour of token lifetime.
  This is the practical difference between A and B.
- **One extra request** after each login or session restore, and one more when
  the window regains focus. It is not per page: the lookup runs when the session
  is established, not on every render or every route change.
- The role query has to be allowed by RLS. Reading one's own profile row is
  already permitted, so this needs no new grant.
- Where the role is read: in one place, `public.current_user_role()`. The
  browser calls it, and every privileged Edge Function calls it with the
  caller's own JWT, so the function runs as the caller and the same column
  decides everywhere.
- The loading state is about the session alone. The role arrives after the
  session, because it comes from the database: `isLoading` is cleared as soon
  as the session is known, and `isRoleResolved` tells the admin routes whether
  the role is known yet. A role lookup that fails or times out never makes the
  app unusable.
- `AuthContext` gains an async step: the role is resolved after the session.
  `isLoading` covers the session, and `isRoleResolved` covers the role, so a
  role that never arrives cannot hold the app in its loading state. Any
  component that renders while
  `role` is `null` must treat it as "not an admin yet" — that is already the
  behaviour, but the loading window is slightly longer, which is visible on
  slow connections.
- Bigger diff: `AuthContext`, its tests, and the new RPC must stay in step.

**Risk** — Medium. More moving parts in the login path, and the role is
`null` for a little longer after login.

## Option C — Keep both, fix only the writers

**What changes**

1. The same RLS work as A and B (the escalation is closed).
2. `accept-invite` stops overwriting `user_metadata`.

Nothing else changes. The browser keeps reading the JWT claim; the server
keeps reading the column.

**Consequences**

- The escalation is closed, which was the actual security defect.
- The divergence class stays open. Any future code path that writes one copy
  and not the other reintroduces it, and nothing in the code base will fail
  loudly when that happens.
- The "admin promotes a user, the user sees no admin menu for up to an hour"
  behaviour stays.
- Smallest diff of the three.

**Risk** — Low for security, medium for correctness over time. This is the
option that relies on discipline rather than structure.

## Comparison

| | A: DB decides, claim mirrors | B: DB decides everywhere | C: only fix the writers |
| --- | --- | --- | --- |
| Escalation closed | Yes | Yes | Yes |
| Single source of truth | Server yes, UI mirrors | Yes, everywhere | No |
| Extra request per session | None | One, on session establishment | None |
| Role change visible to the target | Up to ~1h (token expiry) | Seconds to minutes (refetch) | Up to ~1h |
| Code that can drift | Claim vs column (read-only drift) | None | Claim vs column (writable drift) |
| Diff size | Small | Medium | Smallest |
| Test surface | EF tests | EF tests + `AuthContext` + RLS | EF tests |

## Recommendation

**Option B**, because it is the only one where "the database is the source of
truth" is true for the server *and* the browser, and because it removes the
one-hour staleness window without changing any component's interface. The
extra request is a single cached row read after login, which is cheaper than
the class of bug it removes.

If the priority is the smallest possible diff right now, take option A: it
closes the hole and keeps the UI untouched, and option B can be done later
without redoing any of it, because A's changes are a strict subset of B's.

## Related work in the same branch

- The RLS hardening (the escalation itself) is in scope regardless of the
  option chosen here.
- `update-user-role` keeps writing both copies. Under option B it can keep
  doing so (the claim is then only informational), but it must keep the claim
  updated for any consumer that still reads it.
