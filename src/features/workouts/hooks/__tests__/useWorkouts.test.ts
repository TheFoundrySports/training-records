import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createElement, type ReactNode } from 'react'
import { useWorkouts } from '../useWorkouts'

type QueryCall = { method: string; args: unknown[] }
type TableCall = { table: string; calls: QueryCall[] }
type MockResponse = { data: unknown; error: unknown }

/** Minimal stand-in for a PostgREST query builder: chainable, thenable. */
interface MockBuilder {
  select: (...args: unknown[]) => MockBuilder
  eq: (...args: unknown[]) => MockBuilder
  in: (...args: unknown[]) => MockBuilder
  order: (...args: unknown[]) => MockBuilder
  then: (
    onFulfilled: (value: MockResponse) => unknown,
    onRejected?: (reason: unknown) => unknown,
  ) => Promise<unknown>
}

const mockSupabase = vi.hoisted(() => {
  const tableCalls: TableCall[] = []
  const responses = new Map<string, MockResponse>()

  const from = vi.fn((table: string) => {
    const calls: QueryCall[] = []
    tableCalls.push({ table, calls })

    const builder: MockBuilder = {
      select: vi.fn((...args: unknown[]) => {
        calls.push({ method: 'select', args })
        return builder
      }),
      eq: vi.fn((...args: unknown[]) => {
        calls.push({ method: 'eq', args })
        return builder
      }),
      in: vi.fn((...args: unknown[]) => {
        calls.push({ method: 'in', args })
        return builder
      }),
      order: vi.fn((...args: unknown[]) => {
        calls.push({ method: 'order', args })
        return builder
      }),
      then: (onFulfilled, onRejected) =>
        Promise.resolve(responses.get(table) ?? { data: [], error: null }).then(
          onFulfilled,
          onRejected,
        ),
    }

    return builder
  })

  /** Every builder call recorded for a given table, in call order. */
  function callsFor(table: string): QueryCall[] {
    return tableCalls.filter((entry) => entry.table === table).flatMap((entry) => entry.calls)
  }

  function reset() {
    tableCalls.length = 0
    responses.clear()
    from.mockClear()
  }

  return { from, tableCalls, responses, callsFor, reset }
})

vi.mock('@/lib/supabase', () => ({
  supabase: { from: mockSupabase.from },
}))

function makeQueryClient() {
  return new QueryClient({ defaultOptions: { queries: { retry: false } } })
}

function makeWrapper(queryClient: QueryClient) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return createElement(QueryClientProvider, { client: queryClient }, children)
  }
}

const workoutRow = {
  id: 'w1',
  user_id: 'u1',
  title: 'Morning WOD',
  type: 'crossfit',
  performed_at: '2026-04-05T08:00:00.000Z',
  duration_minutes: 45,
  notes: null,
  enhanced_notes: null,
  rpe: null,
  wod_text: null,
  wod_format: null,
  payload: null,
  created_at: '2026-04-05T08:00:00.000Z',
  updated_at: '2026-04-05T08:00:00.000Z',
}

describe('useWorkouts', () => {
  beforeEach(() => {
    mockSupabase.reset()
  })

  it('queries only the workouts table when no outcome is given (no extra request)', async () => {
    mockSupabase.responses.set('workouts', { data: [workoutRow], error: null })
    const queryClient = makeQueryClient()

    const { result } = renderHook(() => useWorkouts(), { wrapper: makeWrapper(queryClient) })

    await waitFor(() => expect(result.current.isSuccess).toBe(true))

    expect(mockSupabase.from).toHaveBeenCalledTimes(1)
    expect(mockSupabase.from).toHaveBeenCalledWith('workouts')
    expect(mockSupabase.callsFor('bjj_roll_events')).toEqual([])
    // The unfiltered query is exactly the one that runs today.
    expect(mockSupabase.callsFor('workouts').map((call) => call.method)).toEqual(['select', 'order'])
    expect(result.current.data).toHaveLength(1)
  })

  it('keeps the type filter behaviour unchanged when no outcome is given', async () => {
    mockSupabase.responses.set('workouts', { data: [workoutRow], error: null })
    const queryClient = makeQueryClient()

    const { result } = renderHook(() => useWorkouts({ type: 'crossfit' }), {
      wrapper: makeWrapper(queryClient),
    })

    await waitFor(() => expect(result.current.isSuccess).toBe(true))

    expect(mockSupabase.callsFor('workouts')).toContainEqual({ method: 'eq', args: ['type', 'crossfit'] })
    expect(mockSupabase.callsFor('bjj_roll_events')).toEqual([])
  })

  it('resolves the roll events first and restricts the workout query to the matching ids', async () => {
    mockSupabase.responses.set('bjj_roll_events', {
      data: [{ workout_id: 'w1' }, { workout_id: 'w2' }],
      error: null,
    })
    mockSupabase.responses.set('workouts', { data: [workoutRow], error: null })
    const queryClient = makeQueryClient()

    const { result } = renderHook(() => useWorkouts({ outcome: 'neutral' }), {
      wrapper: makeWrapper(queryClient),
    })

    await waitFor(() => expect(result.current.isSuccess).toBe(true))

    expect(mockSupabase.from).toHaveBeenCalledWith('bjj_roll_events')
    expect(mockSupabase.callsFor('bjj_roll_events')).toContainEqual({
      method: 'select',
      args: ['workout_id'],
    })
    expect(mockSupabase.callsFor('bjj_roll_events')).toContainEqual({
      method: 'eq',
      args: ['outcome', 'neutral'],
    })
    expect(mockSupabase.callsFor('workouts')).toContainEqual({
      method: 'in',
      args: ['id', ['w1', 'w2']],
    })
  })

  it('counts only confirmed rolls so the list matches the dashboard tiles', async () => {
    mockSupabase.responses.set('bjj_roll_events', { data: [{ workout_id: 'w1' }], error: null })
    mockSupabase.responses.set('workouts', { data: [workoutRow], error: null })
    const queryClient = makeQueryClient()

    const { result } = renderHook(() => useWorkouts({ outcome: 'neutral' }), {
      wrapper: makeWrapper(queryClient),
    })

    await waitFor(() => expect(result.current.isSuccess).toBe(true))

    // The dashboard outcome tiles aggregate `status = 'confirmed'` rolls only
    // (supabase/migrations/20260615000001_bjj_dashboard_data_window_scoped.sql),
    // and the backfill migration inserts `status = 'proposed'` placeholder
    // rows with outcome 'neutral'. Without this filter the drill-down would
    // list workouts the tile does not count.
    expect(mockSupabase.callsFor('bjj_roll_events')).toContainEqual({
      method: 'eq',
      args: ['status', 'confirmed'],
    })
  })

  it('returns an empty list when no roll matches the outcome', async () => {
    mockSupabase.responses.set('bjj_roll_events', { data: [], error: null })
    const queryClient = makeQueryClient()

    const { result } = renderHook(() => useWorkouts({ outcome: 'submission' }), {
      wrapper: makeWrapper(queryClient),
    })

    await waitFor(() => expect(result.current.isSuccess).toBe(true))

    expect(result.current.data).toEqual([])
    // The workout query is skipped: an empty `in` list is not a valid PostgREST filter.
    expect(mockSupabase.from).not.toHaveBeenCalledWith('workouts')
  })

  it('deduplicates workout ids when a workout has several rolls with the same outcome', async () => {
    mockSupabase.responses.set('bjj_roll_events', {
      data: [{ workout_id: 'w1' }, { workout_id: 'w1' }, { workout_id: 'w2' }],
      error: null,
    })
    mockSupabase.responses.set('workouts', { data: [workoutRow], error: null })
    const queryClient = makeQueryClient()

    const { result } = renderHook(() => useWorkouts({ outcome: 'position_gain' }), {
      wrapper: makeWrapper(queryClient),
    })

    await waitFor(() => expect(result.current.isSuccess).toBe(true))

    expect(mockSupabase.callsFor('workouts')).toContainEqual({
      method: 'in',
      args: ['id', ['w1', 'w2']],
    })
  })

  it('combines the type filter with the outcome filter', async () => {
    mockSupabase.responses.set('bjj_roll_events', { data: [{ workout_id: 'w1' }], error: null })
    mockSupabase.responses.set('workouts', { data: [workoutRow], error: null })
    const queryClient = makeQueryClient()

    const { result } = renderHook(() => useWorkouts({ type: 'bjj', outcome: 'submission' }), {
      wrapper: makeWrapper(queryClient),
    })

    await waitFor(() => expect(result.current.isSuccess).toBe(true))

    expect(mockSupabase.callsFor('workouts')).toContainEqual({ method: 'eq', args: ['type', 'bjj'] })
    expect(mockSupabase.callsFor('workouts')).toContainEqual({ method: 'in', args: ['id', ['w1']] })
  })

  it('uses a distinct query key for the filtered list so it cannot reuse the unfiltered entry', async () => {
    mockSupabase.responses.set('bjj_roll_events', { data: [{ workout_id: 'w1' }], error: null })
    mockSupabase.responses.set('workouts', { data: [workoutRow], error: null })
    const queryClient = makeQueryClient()

    const { result } = renderHook(() => useWorkouts({ outcome: 'neutral' }), {
      wrapper: makeWrapper(queryClient),
    })

    await waitFor(() => expect(result.current.isSuccess).toBe(true))

    const keys = queryClient.getQueryCache().getAll().map((query) => query.queryKey)
    expect(keys).toContainEqual(['workouts', 'all', 'neutral'])
    expect(keys).not.toContainEqual(['workouts', 'all'])
  })

  it('surfaces a roll event query error', async () => {
    mockSupabase.responses.set('bjj_roll_events', {
      data: null,
      error: { code: 'PGRST200', message: 'Relation missing', details: null },
    })
    const queryClient = makeQueryClient()

    const { result } = renderHook(() => useWorkouts({ outcome: 'neutral' }), {
      wrapper: makeWrapper(queryClient),
    })

    await waitFor(() => expect(result.current.isError).toBe(true))

    expect(result.current.error).toMatchObject({
      error: { code: 'PGRST200', message: 'Relation missing' },
    })
  })
})
