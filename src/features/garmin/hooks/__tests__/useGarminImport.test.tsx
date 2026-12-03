import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, waitFor, act } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { ReactNode } from 'react'
import { EDGE_FUNCTION_PROVIDER_TIMEOUT_MS } from '@/lib/edge-function'
import { useGarminImport } from '../useGarminImport'

// ── Mock supabase client ────────────────────────────────────────────────────

const mockInvoke = vi.fn()

vi.mock('@/lib/supabase', () => ({
  supabase: {
    functions: {
      invoke: (...args: unknown[]) => mockInvoke(...args),
    },
  },
}))

// ── The bound ──────────────────────────────────────────────────────────────────
// The bound is defined ONCE, in the shared module (`src/lib/edge-function.ts`),
// and every call site imports it. Neither call here only touches the database:
// the FIT upload carries a file over the network, and the evaluation asks an
// AI provider for its answer. So both get the bound a provider call gets -
// the repository's own server-side convention for an outbound provider call
// (`supabase/functions/workout-notes-ai/index.ts`).
const TIMEOUT_MS = 30000

/** The hook's source, for the structural check that the bound is not redeclared. */
const HOOK_SOURCE = readFileSync(resolve(__dirname, '../useGarminImport.ts'), 'utf8')

// ── Helpers ────────────────────────────────────────────────────────────────

function makeQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  })
}

function makeWrapper(queryClient: QueryClient) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  }
}

/** What `garmin-import` answers: the row it created for the uploaded file. */
const IMPORT_RESULT = {
  garminActivityId: 'activity-1',
  metrics: {
    elapsedTimeSeconds: 3600,
    avgHeartRate: 140,
    maxHeartRate: 175,
    trainingLoad: 120,
    recoveryTimeHours: 24,
    calories: 700,
    vo2max: 52,
    hrZone1Seconds: 600,
    hrZone2Seconds: 1200,
    hrZone3Seconds: 900,
    hrZone4Seconds: 600,
    hrZone5Seconds: 300,
  },
}

/** What `training-evaluation` answers: the evaluation the AI provider gave. */
const EVALUATION_RESPONSE = {
  evaluation: {
    id: 'evaluation-1',
    summary: 'A solid aerobic base with room to grow.',
    readiness_level: 'good',
    next_session_suggestion: 'Keep the intensity low tomorrow.',
    adaptation_warning: null,
  },
}

// ── Tests ──────────────────────────────────────────────────────────────────────

describe('useGarminImport', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('uploads the FIT file, bounded at the 30 seconds a provider call gets', async () => {
    const queryClient = makeQueryClient()
    mockInvoke.mockResolvedValueOnce({ data: IMPORT_RESULT, error: null })
    mockInvoke.mockResolvedValueOnce({ data: EVALUATION_RESPONSE, error: null })

    const { result } = renderHook(() => useGarminImport(), {
      wrapper: makeWrapper(queryClient),
    })

    const file = new File(['fit-bytes'], 'activity.fit', {
      type: 'application/octet-stream',
    })

    await act(async () => {
      result.current.importAndEvaluate(file, 'workout-1')
    })

    await waitFor(() => expect(result.current.importResult).not.toBeNull())

    // The upload carries a file over the network: it gets the bound a
    // provider call gets, not the one a database call gets. A five-second
    // bound would cut the upload off with the file still on its way.
    expect(mockInvoke).toHaveBeenNthCalledWith(1, 'garmin-import', {
      body: expect.any(FormData),
      timeout: TIMEOUT_MS,
    })
    // The bound this call uses is the one the shared module defines.
    expect(TIMEOUT_MS).toBe(EDGE_FUNCTION_PROVIDER_TIMEOUT_MS)
  })

  it('sends the FIT file and the workout with the upload', async () => {
    const queryClient = makeQueryClient()
    mockInvoke.mockResolvedValueOnce({ data: IMPORT_RESULT, error: null })
    mockInvoke.mockResolvedValueOnce({ data: EVALUATION_RESPONSE, error: null })

    const { result } = renderHook(() => useGarminImport(), {
      wrapper: makeWrapper(queryClient),
    })

    const file = new File(['fit-bytes'], 'activity.fit', {
      type: 'application/octet-stream',
    })

    await act(async () => {
      result.current.importAndEvaluate(file, 'workout-1')
    })

    await waitFor(() => expect(result.current.importResult).not.toBeNull())

    const [, options] = mockInvoke.mock.calls[0]
    const form = options.body as FormData
    expect(form.get('workout_id')).toBe('workout-1')
    expect(form.get('file')).toBeInstanceOf(File)
  })

  it('asks for the evaluation, bounded at the 30 seconds a provider call gets', async () => {
    const queryClient = makeQueryClient()
    mockInvoke.mockResolvedValueOnce({ data: IMPORT_RESULT, error: null })
    mockInvoke.mockResolvedValueOnce({ data: EVALUATION_RESPONSE, error: null })

    const { result } = renderHook(() => useGarminImport(), {
      wrapper: makeWrapper(queryClient),
    })

    const file = new File(['fit-bytes'], 'activity.fit', {
      type: 'application/octet-stream',
    })

    await act(async () => {
      result.current.importAndEvaluate(file, 'workout-1')
    })

    await waitFor(() => expect(result.current.evaluation).not.toBeNull())

    // The evaluation asks an AI provider for its answer, so it waits on
    // somebody else: it gets the bound a provider call gets too.
    expect(mockInvoke).toHaveBeenNthCalledWith(2, 'training-evaluation', {
      body: { garmin_activity_id: 'activity-1' },
      timeout: TIMEOUT_MS,
    })
    expect(TIMEOUT_MS).toBe(EDGE_FUNCTION_PROVIDER_TIMEOUT_MS)
  })

  it('takes the bound from the shared module instead of declaring its own', () => {
    // Why a structural check: the bound is a value, so a hook that declared
    // its own copy would behave the same. The rule that keeps ONE
    // definition is a structural one, and it is the rule that matters the
    // day the shared bound changes.
    expect(HOOK_SOURCE).not.toMatch(
      /const\s+(EDGE_FUNCTION_TIMEOUT_MS|EDGE_FUNCTION_PROVIDER_TIMEOUT_MS)\s*=/,
    )
    expect(HOOK_SOURCE).toMatch(
      /import\s*\{[^}]*EDGE_FUNCTION_PROVIDER_TIMEOUT_MS[^}]*\}\s*from\s*'@\/lib\/edge-function'/,
    )
  })
})
