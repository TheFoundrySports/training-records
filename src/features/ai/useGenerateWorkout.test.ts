import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createElement, type ReactNode } from 'react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { EDGE_FUNCTION_PROVIDER_TIMEOUT_MS } from '@/lib/edge-function'
import { extractEdgeFunctionError, useGenerateWorkout } from './useGenerateWorkout'

// ── Mock supabase client ────────────────────────────────────────────────────
// The hook reaches the Edge Function through `supabase.functions.invoke`,
// so the client is mocked and the call is observed as it is made.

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
// and every call site imports it. This call does NOT only touch the database:
// the function asks an AI provider for the workout, which talks to a provider
// over the network. So it gets the bound a provider call gets - the
// repository's own server-side convention for an outbound provider call
// (`supabase/functions/workout-notes-ai/index.ts`).
const TIMEOUT_MS = 30000

/** The hook's source, for the structural check that the bound is not redeclared. */
const HOOK_SOURCE = readFileSync(resolve(__dirname, './useGenerateWorkout.ts'), 'utf8')

/** A response the hook's own Zod schema accepts. */
const VALID_WORKOUT = {
  title: 'Fran',
  type: 'crossfit',
  performedAt: '2026-04-05T10:00',
  durationMinutes: 10,
  rpe: 8,
}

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
    return createElement(QueryClientProvider, { client: queryClient }, children)
  }
}

/**
 * extractEdgeFunctionError is a pure function — tested directly.
 * It extracts the error message from a Supabase FunctionsHttpError response body.
 */

class MockFunctionsHttpError extends Error {
  response: {
    clone: () => { json: () => Promise<unknown> }
  }

  constructor(message: string, response: { clone: () => { json: () => Promise<unknown> } }) {
    super(message)
    this.name = 'FunctionsHttpError'
    this.response = response
  }
}

describe('extractEdgeFunctionError', () => {
  it('extracts message from error.response.clone().json() body', async () => {
    const mockJsonBody = { error: { code: 'AI_ERROR', message: 'OpenAI API error: 502' } }
    const mockClone = {
      json: vi.fn().mockResolvedValue(mockJsonBody),
    }
    const mockResponse = {
      clone: vi.fn().mockReturnValue(mockClone),
      ok: false,
      status: 502,
    }
    const mockError = new MockFunctionsHttpError(
      'AI Edge Function returned a non-2xx status code error',
      mockResponse,
    )

    const result = await extractEdgeFunctionError(mockError)

    expect(result).toBe('OpenAI API error: 502')
    expect(mockResponse.clone).toHaveBeenCalled()
    expect(mockClone.json).toHaveBeenCalled()
  })

  it('falls back to error.message when response.clone().json() fails', async () => {
    const mockClone = {
      json: vi.fn().mockRejectedValue(new Error('JSON parse error')),
    }
    const mockResponse = {
      clone: vi.fn().mockReturnValue(mockClone),
      ok: false,
      status: 500,
    }
    const mockError = new MockFunctionsHttpError('Some fallback error message', mockResponse)

    const result = await extractEdgeFunctionError(mockError)

    expect(result).toBe('Some fallback error message')
  })

  it('falls back to error.message when response is undefined', async () => {
    const mockError = new Error('No response available')

    const result = await extractEdgeFunctionError(mockError)

    expect(result).toBe('No response available')
  })

  it('extracts message from 401 auth error body', async () => {
    const mockJsonBody = { error: { code: 'AUTH_ERROR', message: 'Invalid or expired token' } }
    const mockClone = {
      json: vi.fn().mockResolvedValue(mockJsonBody),
    }
    const mockResponse = {
      clone: vi.fn().mockReturnValue(mockClone),
      ok: false,
      status: 401,
    }
    const mockError = new MockFunctionsHttpError(
      'AI Edge Function returned a non-2xx status code error',
      mockResponse,
    )

    const result = await extractEdgeFunctionError(mockError)

    expect(result).toBe('Invalid or expired token')
  })

  it('extracts message from 400 bad request body', async () => {
    const mockJsonBody = { error: { message: 'prompt is required' } }
    const mockClone = {
      json: vi.fn().mockResolvedValue(mockJsonBody),
    }
    const mockResponse = {
      clone: vi.fn().mockReturnValue(mockClone),
      ok: false,
      status: 400,
    }
    const mockError = new MockFunctionsHttpError(
      'AI Edge Function returned a non-2xx status code error',
      mockResponse,
    )

    const result = await extractEdgeFunctionError(mockError)

    expect(result).toBe('prompt is required')
  })
})

// ── The bound ─────────────────────────────────────────────────────────────────────

describe('useGenerateWorkout', () => {
  beforeEach(() => {
    mockInvoke.mockReset()
  })

  it('generates the workout, bounded at the 30 seconds a provider call gets', async () => {
    mockInvoke.mockResolvedValueOnce({ data: VALID_WORKOUT, error: null })

    const queryClient = makeQueryClient()
    const { result } = renderHook(() => useGenerateWorkout(), {
      wrapper: makeWrapper(queryClient),
    })

    await result.current.mutateAsync('a hard Fran')

    // The function asks an AI provider for the workout, so the call waits on
    // somebody else: it gets the bound a provider call gets, not the one a
    // database call gets. A five-second bound would cut the call off.
    expect(mockInvoke).toHaveBeenCalledWith('ai-generate', {
      body: { prompt: 'a hard Fran' },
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
})
