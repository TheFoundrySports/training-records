import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { ReactNode } from 'react'
import { EDGE_FUNCTION_PROVIDER_TIMEOUT_MS } from '@/lib/edge-function'
import { useBJJSectionAI } from '../hooks/useBJJSectionAI'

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
// and every call site imports it. This call does NOT only touch the database:
// the function asks an AI provider for the section, which talks to a provider
// over the network. So it gets the bound a provider call gets - the
// repository's own server-side convention for an outbound provider call
// (`supabase/functions/workout-notes-ai/index.ts`).
const TIMEOUT_MS = 30000

/** The hook's source, for the structural check that the bound is not redeclared. */
const HOOK_SOURCE = readFileSync(resolve(__dirname, '../hooks/useBJJSectionAI.ts'), 'utf8')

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

/** A response the hook's own Zod schema accepts. */
const VALID_RESPONSE = {
  ai_description: 'You drilled the scissor sweep from closed guard.',
  matched_technique_ids: ['11111111-1111-4111-8111-111111111111'],
  rolls: [],
}

// ── Tests ──────────────────────────────────────────────────────────────────────

describe('useBJJSectionAI', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('enhances the section, bounded at the 30 seconds a provider call gets', async () => {
    const queryClient = makeQueryClient()
    mockInvoke.mockResolvedValueOnce({ data: VALID_RESPONSE, error: null })

    const { result } = renderHook(() => useBJJSectionAI(), {
      wrapper: makeWrapper(queryClient),
    })

    await result.current.enhanceAsync({
      section_goal: 'Sparring from closed guard',
      raw_description: 'I scissor-swept from closed guard and got the mount.',
    })

    // The function asks an AI provider for the section, so the call waits on
    // somebody else: it gets the bound a provider call gets, not the one a
    // database call gets. A five-second bound would cut the call off.
    expect(mockInvoke).toHaveBeenCalledWith('bjj-section-ai', {
      body: {
        section_goal: 'Sparring from closed guard',
        raw_description: 'I scissor-swept from closed guard and got the mount.',
      },
      timeout: TIMEOUT_MS,
    })
    // The bound this call uses is the one the shared module defines.
    expect(TIMEOUT_MS).toBe(EDGE_FUNCTION_PROVIDER_TIMEOUT_MS)
  })

  it('returns the enhanced section the function answered', async () => {
    const queryClient = makeQueryClient()
    mockInvoke.mockResolvedValueOnce({ data: VALID_RESPONSE, error: null })

    const { result } = renderHook(() => useBJJSectionAI(), {
      wrapper: makeWrapper(queryClient),
    })

    const enhanced = await result.current.enhanceAsync({
      section_goal: 'Sparring from closed guard',
      raw_description: 'I scissor-swept from closed guard and got the mount.',
    })

    expect(enhanced).toMatchObject({ ai_description: VALID_RESPONSE.ai_description })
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
