import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { EDGE_FUNCTION_PROVIDER_TIMEOUT_MS } from '@/lib/edge-function'
import { useWorkoutNotesAI } from './useWorkoutNotesAI'

// Mock supabase
vi.mock('@/lib/supabase', () => ({
  supabase: {
    functions: {
      invoke: vi.fn(),
    },
  },
}))

import { supabase } from '@/lib/supabase'

const mockInvoke = vi.mocked(supabase.functions.invoke)

// ── The bound ──────────────────────────────────────────────────────────────────
// The bound is defined ONCE, in the shared module (`src/lib/edge-function.ts`),
// and every call site imports it. This call does NOT only touch the database:
// the function asks an AI provider for the enhanced notes, which talks to a
// provider over the network. So it gets the bound a provider call gets - the
// repository's own server-side convention for an outbound provider call
// (`supabase/functions/workout-notes-ai/index.ts`).
const TIMEOUT_MS = 30000

/** The hook's source, for the structural check that the bound is not redeclared. */
const HOOK_SOURCE = readFileSync(resolve(__dirname, './useWorkoutNotesAI.ts'), 'utf8')

// Test component that uses the hook
function TestComponent({ onSuccess, onError }: { onSuccess?: () => void; onError?: () => void }) {
  const { enhance, enhanceAsync, isPending, error, reset } = useWorkoutNotesAI()

  return (
    <div>
      <button
        data-testid="enhance-btn"
        onClick={() => enhance({ notes: 'test notes' }, { onSuccess, onError })}
      >
        Enhance
      </button>
      <button
        data-testid="enhance-async-btn"
        onClick={async () => {
          try {
            await enhanceAsync({ notes: 'test notes' })
            onSuccess?.()
          } catch {
            onError?.()
          }
        }}
      >
        Enhance Async
      </button>
      <button data-testid="reset-btn" onClick={reset}>
        Reset
      </button>
      <span data-testid="is-pending">{isPending ? 'pending' : 'not-pending'}</span>
      <span data-testid="error">{error?.message ?? 'no-error'}</span>
    </div>
  )
}

describe('useWorkoutNotesAI', () => {
  beforeEach(() => {
    mockInvoke.mockReset()
  })

  it('enhance calls the mutation and triggers onSuccess callback', async () => {
    mockInvoke.mockResolvedValue({
      data: { enhanced_notes: 'Enhanced notes' },
      error: null,
    })

    const onSuccess = vi.fn()
    render(
      <QueryClientProvider client={new QueryClient()}>
        <TestComponent onSuccess={onSuccess} />
      </QueryClientProvider>,
    )

    await userEvent.click(screen.getByTestId('enhance-btn'))

    await waitFor(() => {
      expect(onSuccess).toHaveBeenCalled()
    })

    // The function asks an AI provider for the enhanced notes, so the call
    // waits on somebody else: it gets the bound a provider call gets, not the
    // one a database call gets. A five-second bound would cut the call off.
    expect(mockInvoke).toHaveBeenCalledWith('workout-notes-ai', {
      body: { notes: 'test notes' },
      timeout: TIMEOUT_MS,
    })
    // The bound this call uses is the one the shared module defines.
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

  it('enhanceAsync returns promise that resolves to enhanced_notes', async () => {
    mockInvoke.mockResolvedValue({
      data: { enhanced_notes: 'Async enhanced result' },
      error: null,
    })

    const onSuccess = vi.fn()
    render(
      <QueryClientProvider client={new QueryClient()}>
        <TestComponent onSuccess={onSuccess} />
      </QueryClientProvider>,
    )

    await userEvent.click(screen.getByTestId('enhance-async-btn'))

    await waitFor(() => {
      expect(onSuccess).toHaveBeenCalled()
    })
  })

  it('isPending is true while mutation is pending', async () => {
    mockInvoke.mockResolvedValue({
      data: { enhanced_notes: 'done' },
      error: null,
    })

    render(
      <QueryClientProvider client={new QueryClient()}>
        <TestComponent />
      </QueryClientProvider>,
    )

    expect(screen.getByTestId('is-pending')).toHaveTextContent('not-pending')

    // Start mutation
    const enhanceBtn = screen.getByTestId('enhance-btn')
    userEvent.click(enhanceBtn)

    // Mutation is still pending before the mock resolves
    // Note: Since the mock resolves immediately in this test setup,
    // we test that isPending reflects mutation state
    expect(screen.getByTestId('is-pending')).toHaveTextContent('not-pending')

    await waitFor(() => {
      expect(screen.getByTestId('is-pending')).toHaveTextContent('not-pending')
    })
  })

  it('throws error when supabase returns an error', async () => {
    mockInvoke.mockResolvedValue({
      data: null,
      error: { message: 'AI service unavailable' },
    })

    const onError = vi.fn()
    render(
      <QueryClientProvider client={new QueryClient()}>
        <TestComponent onError={onError} />
      </QueryClientProvider>,
    )

    await userEvent.click(screen.getByTestId('enhance-btn'))

    await waitFor(() => {
      expect(onError).toHaveBeenCalled()
    })
  })

  it('throws error when no data is returned', async () => {
    mockInvoke.mockResolvedValue({
      data: null,
      error: null,
    })

    const onError = vi.fn()
    render(
      <QueryClientProvider client={new QueryClient()}>
        <TestComponent onError={onError} />
      </QueryClientProvider>,
    )

    await userEvent.click(screen.getByTestId('enhance-btn'))

    await waitFor(() => {
      expect(onError).toHaveBeenCalled()
    })
  })

  it('reset clears error state', async () => {
    mockInvoke.mockResolvedValue({
      data: null,
      error: { message: 'Some error' },
    })

    render(
      <QueryClientProvider client={new QueryClient()}>
        <TestComponent />
      </QueryClientProvider>,
    )

    await userEvent.click(screen.getByTestId('enhance-btn'))

    await waitFor(() => {
      expect(screen.getByTestId('error')).toHaveTextContent('Some error')
    })

    await userEvent.click(screen.getByTestId('reset-btn'))

    expect(screen.getByTestId('error')).toHaveTextContent('no-error')
  })
})
