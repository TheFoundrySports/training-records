import { describe, it, expect, vi } from 'vitest'
import { screen, within } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { WorkoutListPage } from './WorkoutListPage'
import type { Workout } from '../workout.types'
import type { useWorkouts } from '../hooks/useWorkouts'
import { renderWithMuiTheme } from '../theme/renderWithMuiTheme'

// Mock the hook module
vi.mock('../hooks/useWorkouts', () => ({
  useWorkouts: vi.fn(),
  useWorkout: vi.fn(),
}))

// Stub the auth context. Default to admin so existing tests — which were
// written assuming all header actions render — keep passing without
// modification. Tests that exercise the admin gating override this
// mock per-test (athletes / no role).
const mockUseAuth = vi.fn()
vi.mock('@/features/auth/AuthContext', () => ({
  useAuth: () => mockUseAuth(),
}))

import { useWorkouts as useWorkoutsMock } from '../hooks/useWorkouts'

const mockUseWorkouts = vi.mocked(useWorkoutsMock)

beforeEach(() => {
  mockUseAuth.mockReturnValue({
    session: { user: { id: 'admin-1', user_metadata: { role: 'admin' } } },
    user: { id: 'admin-1', user_metadata: { role: 'admin' } },
    role: 'admin',
    isLoading: false,
  })
})

type UseWorkoutsResult = ReturnType<typeof useWorkouts>

function mockReturn(val: Partial<UseWorkoutsResult>) {
  mockUseWorkouts.mockReturnValue(val as unknown as UseWorkoutsResult)
}

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  // Use a tiny shim so we can compose the MUI theme wrapper with the
  // existing QueryClient + MemoryRouter wrappers without restructuring every test.
  return renderWithMuiTheme(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <WorkoutListPage />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

/** Exposes the current location search string so URL changes can be asserted. */
function LocationProbe() {
  const location = useLocation()
  return <div data-testid="location-search">{location.search}</div>
}

/** Render the page at a given URL (query params included). */
function renderPageAt(initialEntry: string) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return renderWithMuiTheme(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <LocationProbe />
        <WorkoutListPage />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

const sampleWorkouts: Workout[] = [
  {
    id: 'w1',
    userId: 'u1',
    title: 'Morning WOD',
    type: 'crossfit',
    performedAt: '2026-04-05T08:00:00.000Z',
    durationMinutes: 45,
    createdAt: '2026-04-05T08:00:00.000Z',
    updatedAt: '2026-04-05T08:00:00.000Z',
  },
  {
    id: 'w2',
    userId: 'u1',
    title: 'Functional Flow',
    type: 'functional',
    performedAt: '2026-04-04T10:00:00.000Z',
    durationMinutes: 60,
    rpe: 7,
    notes: 'Good session',
    createdAt: '2026-04-04T10:00:00.000Z',
    updatedAt: '2026-04-04T10:00:00.000Z',
  },
]

describe('WorkoutListPage', () => {
  it('shows loading skeleton while fetching', () => {
    mockReturn({ data: undefined, isLoading: true, isError: false, error: null })
    renderPage()
    expect(screen.getByRole('status', { name: /loading workouts/i })).toBeInTheDocument()
  })

  it('shows empty state when there are no workouts', () => {
    mockReturn({ data: [], isLoading: false, isError: false, error: null })
    renderPage()
    expect(screen.getByText(/no workouts yet/i)).toBeInTheDocument()
  })

  it('shows error state when query fails', () => {
    mockReturn({
      data: undefined,
      isLoading: false,
      isError: true,
      error: {
        error: { code: 'NETWORK_ERROR', message: 'Network request failed' },
      } as unknown as Error,
    })
    renderPage()
    expect(screen.getByRole('alert')).toBeInTheDocument()
    expect(screen.getByText(/failed to load workouts/i)).toBeInTheDocument()
  })

  it('renders workout cards with title, type, date, and duration', () => {
    mockReturn({ data: sampleWorkouts, isLoading: false, isError: false, error: null })
    renderPage()

    expect(screen.getByText('Morning WOD')).toBeInTheDocument()
    expect(screen.getByText('Functional Flow')).toBeInTheDocument()
    expect(screen.getByText(/45 min/i)).toBeInTheDocument()
    expect(screen.getByText(/60 min/i)).toBeInTheDocument()
    // Chips now display human-readable labels via CATEGORY_LABELS, not the raw
    // `workout.type` token. The toggle buttons still use the raw token ("BJJ"),
    // so scoping to the list avoids collisions like before.
    const list = screen.getByRole('list', { name: /workout list/i })
    expect(within(list).getByText('CrossFit')).toBeInTheDocument()
    expect(within(list).getByText('Functional')).toBeInTheDocument()
  })

  it('each workout card links to the detail page', () => {
    mockReturn({ data: sampleWorkouts, isLoading: false, isError: false, error: null })
    renderPage()

    const links = screen.getAllByRole('link')
    const hrefs = links.map((l) => l.getAttribute('href'))
    expect(hrefs).toContain('/workouts/w1')
    expect(hrefs).toContain('/workouts/w2')
  })

  it('renders the Log workout button', () => {
    mockReturn({ data: [], isLoading: false, isError: false, error: null })
    renderPage()
    // Two "Log workout" buttons exist: header action + empty-state CTA
    expect(screen.getAllByRole('button', { name: /log workout/i }).length).toBeGreaterThan(0)
  })

  it('renders four filter toggle buttons', () => {
    mockReturn({ data: sampleWorkouts, isLoading: false, isError: false, error: null })
    renderPage()
    const toggleGroup = screen.getByRole('group', { name: /filter workouts by type/i })
    expect(toggleGroup).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^all$/i, pressed: true })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^crossfit$/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^functional$/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^bjj$/i })).toBeInTheDocument()
  })

  it('filters by CrossFit when that toggle is clicked', async () => {
    const user = (await import('@testing-library/user-event')).default
    mockReturn({ data: [], isLoading: false, isError: false, error: null })
    renderPage()
    await user.click(screen.getByRole('button', { name: /^crossfit$/i }))
    expect(mockUseWorkouts).toHaveBeenLastCalledWith({ type: 'crossfit' })
  })

  it('renders the category icon per workout (Whatshot / SelfImprovement / BjjBeltIcon)', () => {
    const allTypes: Workout[] = [
      {
        id: 'wc',
        userId: 'u1',
        title: 'CrossFit WOD',
        type: 'crossfit',
        performedAt: '2026-04-05T08:00:00.000Z',
        durationMinutes: 45,
        createdAt: '2026-04-05T08:00:00.000Z',
        updatedAt: '2026-04-05T08:00:00.000Z',
      },
      {
        id: 'wf',
        userId: 'u1',
        title: 'Functional Flow',
        type: 'functional',
        performedAt: '2026-04-04T10:00:00.000Z',
        durationMinutes: 60,
        createdAt: '2026-04-04T10:00:00.000Z',
        updatedAt: '2026-04-04T10:00:00.000Z',
      },
      {
        id: 'wb',
        userId: 'u1',
        title: 'BJJ Rolls',
        type: 'bjj',
        performedAt: '2026-04-03T10:00:00.000Z',
        durationMinutes: 45,
        createdAt: '2026-04-03T10:00:00.000Z',
        updatedAt: '2026-04-03T10:00:00.000Z',
      },
    ]
    mockReturn({ data: allTypes, isLoading: false, isError: false, error: null })
    renderPage()
    expect(screen.getByTestId('category-icon-crossfit')).toBeInTheDocument()
    expect(screen.getByTestId('category-icon-functional')).toBeInTheDocument()
        expect(screen.getByTestId('category-icon-bjj')).toBeInTheDocument()
      })

      it('BJJ chip displays the friendly label "Brazilian JiuJitsu" (not raw "bjj")', () => {
        const bjjWorkout: Workout = {
          id: 'wbj',
          userId: 'u1',
          title: 'BJJ Rolls',
          type: 'bjj',
          performedAt: '2026-04-05T08:00:00.000Z',
          durationMinutes: 45,
          createdAt: '2026-04-05T08:00:00.000Z',
          updatedAt: '2026-04-05T08:00:00.000Z',
        }
        mockReturn({ data: [bjjWorkout], isLoading: false, isError: false, error: null })
        renderPage()
        const list = screen.getByRole('list', { name: /workout list/i })
        expect(within(list).getByText('Brazilian JiuJitsu')).toBeInTheDocument()
        expect(within(list).queryByText(/^bjj$/)).not.toBeInTheDocument()
      })

      it('chips have a category-scoped test id (for downstream visual testing)', () => {
    mockReturn({ data: sampleWorkouts, isLoading: false, isError: false, error: null })
    renderPage()
    const list = screen.getByRole('list', { name: /workout list/i })
    expect(within(list).getByTestId('category-chip-crossfit')).toBeInTheDocument()
    expect(within(list).getByTestId('category-chip-functional')).toBeInTheDocument()
  })

  it('Export All button uses MUI Button (not shadcn) and is outlined', () => {
    mockReturn({ data: [], isLoading: false, isError: false, error: null })
    renderPage()
    const exportBtn = screen.getByRole('button', { name: /export all workouts/i })
    // MUI Button renders a button whose className contains 'MuiButton'
    expect(exportBtn.className).toMatch(/MuiButton/)
    // shadcn Base UI Button adds data-slot="button" — must be absent
    expect(exportBtn).not.toHaveAttribute('data-slot')
    // Outlined variant matches the Import button
    expect(exportBtn.className).toMatch(/outlined/i)
  })

  it('Import and Log workout buttons are MUI outlined and contained respectively', () => {
    mockReturn({ data: [], isLoading: false, isError: false, error: null })
    renderPage()
    const importBtn = screen.getByRole('button', { name: /import/i })
    // There are two "Log workout" buttons (header + empty-state CTA); scope to the
    // header stack by filtering to the outlined sibling (Import) and its
    // contained sibling (Log workout in the action row).
    const headerStack = importBtn.parentElement!
    const logBtn = within(headerStack).getByRole('button', { name: /^log workout$/i })
    // Both are MUI
    expect(importBtn.className).toMatch(/MuiButton/)
    expect(logBtn.className).toMatch(/MuiButton/)
    // Hierarchy: Log = contained (primary), Import = outlined (secondary)
    expect(importBtn.className).toMatch(/outlined/i)
    expect(logBtn.className).toMatch(/contained/i)
  })
})

/**
 * Roll outcome drill-down from the BJJ dashboard (issue #94).
 * The dashboard links to `/workouts?outcome=<key>`; the list must read that
 * param, filter by it and expose the active filter.
 */
describe('WorkoutListPage — roll outcome filter from the URL (#94)', () => {
  it('passes a valid outcome param to the workouts hook', () => {
    mockReturn({ data: [], isLoading: false, isError: false, error: null })
    renderPageAt('/workouts?outcome=neutral')
    expect(mockUseWorkouts).toHaveBeenLastCalledWith({ type: 'all', outcome: 'neutral' })
  })

  it('shows the active outcome filter chip with the human label', () => {
    mockReturn({ data: [], isLoading: false, isError: false, error: null })
    renderPageAt('/workouts?outcome=position_gain')
    expect(
      screen.getByRole('button', { name: /outcome filter: position gain/i }),
    ).toBeInTheDocument()
    expect(screen.getByText('Position gain')).toBeInTheDocument()
  })

  it('removes the outcome param from the URL when the chip delete action is used', async () => {
    const user = (await import('@testing-library/user-event')).default
    mockReturn({ data: [], isLoading: false, isError: false, error: null })
    renderPageAt('/workouts?outcome=neutral')

    await user.click(screen.getByTestId('outcome-filter-delete'))

    expect(screen.getByTestId('location-search').textContent).toBe('')
    expect(mockUseWorkouts).toHaveBeenLastCalledWith({ type: 'all' })
    expect(screen.queryByRole('button', { name: /outcome filter/i })).not.toBeInTheDocument()
  })

  it('clears the filter with the Delete key on the focused chip', async () => {
    const user = (await import('@testing-library/user-event')).default
    mockReturn({ data: [], isLoading: false, isError: false, error: null })
    renderPageAt('/workouts?outcome=neutral')

    screen.getByRole('button', { name: /outcome filter: neutral/i }).focus()
    await user.keyboard('{Delete}')

    expect(screen.getByTestId('location-search').textContent).toBe('')
  })

  it('ignores an unknown outcome value (no filter, no chip)', () => {
    mockReturn({ data: [], isLoading: false, isError: false, error: null })
    renderPageAt('/workouts?outcome=side_control')
    expect(mockUseWorkouts).toHaveBeenLastCalledWith({ type: 'all' })
    expect(screen.queryByRole('button', { name: /outcome filter/i })).not.toBeInTheDocument()
  })

  it('keeps the type filter working while the outcome filter is active', async () => {
    const user = (await import('@testing-library/user-event')).default
    mockReturn({ data: [], isLoading: false, isError: false, error: null })
    renderPageAt('/workouts?outcome=neutral')

    await user.click(screen.getByRole('button', { name: /^bjj$/i }))

    expect(mockUseWorkouts).toHaveBeenLastCalledWith({ type: 'bjj', outcome: 'neutral' })
  })
})

/**
 * Admin gating for the Import button on the workouts list (issue #97).
 * Only admins should see Import; athletes and unauthenticated users
 * must not. Log workout and Export All stay visible to everyone.
 */
describe('WorkoutListPage — Import button admin gating (#97)', () => {
  it('shows the Import button for admin users', () => {
    mockReturn({ data: [], isLoading: false, isError: false, error: null })
    renderPage()
    expect(screen.getByRole('button', { name: /import/i })).toBeInTheDocument()
  })

  it('hides the Import button for non-admin users (athlete)', () => {
    mockUseAuth.mockReturnValue({
      session: { user: { id: 'athlete-1', user_metadata: { role: 'athlete' } } },
      user: { id: 'athlete-1', user_metadata: { role: 'athlete' } },
      role: 'athlete',
      isLoading: false,
    })
    mockReturn({ data: [], isLoading: false, isError: false, error: null })
    renderPage()
    expect(screen.queryByRole('button', { name: /^import$/i })).toBeNull()
  })

  it('hides the Import button when the user has no role yet (unauthenticated)', () => {
    mockUseAuth.mockReturnValue({
      session: null,
      user: null,
      role: null,
      isLoading: false,
    })
    mockReturn({ data: [], isLoading: false, isError: false, error: null })
    renderPage()
    expect(screen.queryByRole('button', { name: /^import$/i })).toBeNull()
  })

  it('still shows Export All and Log workout to non-admin users', () => {
    mockUseAuth.mockReturnValue({
      session: { user: { id: 'athlete-1', user_metadata: { role: 'athlete' } } },
      user: { id: 'athlete-1', user_metadata: { role: 'athlete' } },
      role: 'athlete',
      isLoading: false,
    })
    mockReturn({ data: [], isLoading: false, isError: false, error: null })
    renderPage()
    expect(screen.getByRole('button', { name: /export all workouts/i })).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: /log workout/i }).length).toBeGreaterThan(0)
  })
})
