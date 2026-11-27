# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.0.0] — 2026-11-27

First stable release of the training-records web app: a training log for
CrossFit, functional training and Brazilian Jiu-Jitsu, with a calendar, a BJJ
dashboard and a blue-belt progression tracker.

### Added

- **Training log** — create, edit and delete workouts with type (CrossFit,
  Functional, BJJ), duration, RPE and notes; list with category filters,
  CSV/JSON export and an admin-only import.
- **Calendar** — day, week and month views, date-range filter, planned-workout
  distinction, mobile day selection, colour-coded workout chips and category
  colours shared with the workouts list.
- **BJJ section logging** — sessions split into sections with goals, notes and
  enhanced notes, plus per-technique practice tracking with learning thresholds.
- **AI-assisted section enhancement** — Supabase Edge Function
  (`bjj-section-ai`) that extracts techniques, descriptions and rolls from a
  session, with a configurable provider and a mock fallback.
- **BJJ dashboard** — evolution metrics (role balance, technique types, roll
  outcomes, roll flow, recently practiced techniques) with drill-downs into the
  workouts list and the progression view.
- **Blue-belt progression** — 43-requirement checklist with per-item practice
  badges, technique suggestions and a reset action.
- **Auth and administration** — email/password sign-up and sign-in, role-based
  access (athlete / admin), admin invitation flow, unified admin section with
  user management and technique learning thresholds.
- **Garmin import** — `.fit` file import with heart-rate and zone data.
- **Accessibility** — WCAG 2.2 AA audit and fixes across the primary flows.

### Fixed

- `public.user_profiles` no longer exposes `auth.users` through the view
  (Supabase lint 0002): the view runs with `security_invoker` and its own RLS
  policies.
- The AI Edge Function returns a 2xx response when the section form is
  submitted.
- Calendar month grid keeps its columns aligned on mobile and no longer stacks
  into a single column.
- The Import button is hidden for non-admin users, and the workouts header
  actions share one button system.
- Dashboard drill-downs now carry their filter into the destination page:
  `?outcome=` filters the workouts list and `?category=` filters the blue-belt
  progression view.
- Calendar workout chips clear the WCAG AA contrast threshold (4.5:1) on the
  calendar backdrop.

### Changed

- The workouts list and the AI section enhancement migrated to Material UI.
- The app shell navigation drawer and the admin sidebar became responsive.
- CI runs lint, unit tests, a production build, the accessibility specs and the
  calendar end-to-end specs on every merge request.

[1.0.0]: https://github.com/TheFoundrySports/training-records/releases/tag/v1.0.0
