import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  EDGE_FUNCTION_PROVIDER_TIMEOUT_MS,
  EDGE_FUNCTION_TIMEOUT_MS,
  invokeFunction,
} from '../edge-function'

// ── Mock supabase client ─────────────────────────────────────────────────────
// The helper reads the session before it calls the function, so the client is
// mocked: a signed-in user with an access token.

const mockGetSession = vi.fn()

vi.mock('@/lib/supabase', () => ({
  supabase: {
    auth: {
      getSession: (...args: unknown[]) => mockGetSession(...args),
    },
  },
}))

const fetchMock = vi.fn()

// ── The bound ────────────────────────────────────────────────────────────────
// The same bound the app gives its own network calls: the role lookup in
// `src/features/auth/AuthContext.tsx` bounds itself at 5 seconds
// (`ROLE_LOOKUP_TIMEOUT_MS`). A function call gets no longer.

const TIMEOUT_MS = 5000

/** The message a visitor reads when the function does not answer in time. */
function timeoutMessage(name: string): string {
  return `The ${name} function did not answer within ${TIMEOUT_MS / 1000} seconds. Please try again.`
}

/** The parts of a `Response` that `invokeFunction` reads. */
function jsonResponse(body: unknown, ok = true, statusText = 'OK') {
  return {
    ok,
    status: ok ? 200 : 400,
    statusText,
    json: async () => body,
  } as unknown as Response
}

/**
 * A gateway that never answers: the request hangs until it is aborted.
 *
 * A real `fetch` rejects with the reason of the signal when the signal
 * aborts, and this stands in for it.
 */
function neverAnswers() {
  return (_url: string, init: RequestInit) =>
    new Promise<Response>((_resolve, reject) => {
      init.signal?.addEventListener('abort', () => reject(init.signal?.reason))
    })
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('invokeFunction', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubEnv('VITE_SUPABASE_URL', 'http://localhost:54321')
    vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'test-anon-key')
    vi.stubGlobal('fetch', fetchMock)
    mockGetSession.mockResolvedValue({
      data: { session: { access_token: 'mock-jwt-access-token' } },
    })
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  })

  // ── The bound: a function that never answers must not hang for ever ──
  it('rejects with a readable message when the function never answers', async () => {
    vi.useFakeTimers()

    // Vitest's fake timers cannot drive the platform's own
    // `AbortSignal.timeout` timer, so this stand-in aborts the signal when
    // the faked clock reaches the delay - exactly what the platform does.
    const timeoutSpy = vi.spyOn(AbortSignal, 'timeout').mockImplementation((delay: number) => {
      const controller = new AbortController()
      setTimeout(
        () =>
          controller.abort(
            new DOMException('The operation was aborted due to timeout', 'TimeoutError'),
          ),
        delay,
      )
      return controller.signal
    })

    fetchMock.mockImplementation(neverAnswers())

    const startedAt = Date.now()
    const call = invokeFunction({
      name: 'request-password-reset',
      body: { email: 'test@example.com' },
    })

    // Let the helper reach the gateway before the clock moves.
    await vi.advanceTimersByTimeAsync(0)
    expect(fetchMock).toHaveBeenCalledOnce()

    const outcome = await Promise.race([
      call.then(
        () => undefined,
        (error: unknown) => ({ error, at: Date.now() - startedAt }),
      ),
      // The bound is passed twice: a call that has not answered by then is
      // never going to answer.
      vi.advanceTimersByTimeAsync(TIMEOUT_MS * 2).then(() => undefined),
    ])

    expect(outcome?.error, 'the call must reject, not hang').toBeInstanceOf(Error)
    expect((outcome?.error as Error).message).toBe(timeoutMessage('request-password-reset'))
    // The rejection came at the bound, not later.
    expect(outcome?.at).toBe(TIMEOUT_MS)
    // The bound is the one the app uses for its own network calls.
    expect(timeoutSpy).toHaveBeenCalledWith(TIMEOUT_MS)
  })

  it('bounds the request with a signal that can abort it', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ success: true }))

    await invokeFunction({
      name: 'request-password-reset',
      body: { email: 'test@example.com' },
    })

    const init = fetchMock.mock.calls[0][1] as RequestInit
    expect(init.signal).toBeInstanceOf(AbortSignal)
    expect(init.signal?.aborted).toBe(false)
  })

  // ── The bound the helper applies: the default, and the one a caller names ──
  it('bounds the request at the database bound when the caller names none', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ success: true }))

    // The bound the helper applies to the request, recorded as it is made.
    const timeoutSpy = vi
      .spyOn(AbortSignal, 'timeout')
      .mockImplementation(() => new AbortController().signal)

    await invokeFunction({
      name: 'request-password-reset',
      body: { email: 'test@example.com' },
    })

    // A function that only touches the database gets the database bound:
    // the default of the helper IS that bound, so a call site that names no
    // bound of its own is still bounded.
    expect(timeoutSpy).toHaveBeenCalledWith(EDGE_FUNCTION_TIMEOUT_MS)
    // The bound the shared module defines is the one the helper defaults to.
    expect(TIMEOUT_MS).toBe(EDGE_FUNCTION_TIMEOUT_MS)
  })

  it('bounds the request at the bound the caller names', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ success: true }))

    // The signal the helper hands to `fetch`, so the test can prove the
    // request carries the caller's bound and not another one.
    const controller = new AbortController()
    const timeoutSpy = vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => controller.signal)

    await invokeFunction({
      name: 'request-password-reset',
      body: { email: 'test@example.com' },
      timeoutMs: EDGE_FUNCTION_PROVIDER_TIMEOUT_MS,
    })

    // A call that waits on somebody else - an AI provider, the mail relay, a
    // file on its way over the network - names the longer bound, and the
    // helper hands exactly that bound to the request.
    expect(timeoutSpy).toHaveBeenCalledWith(EDGE_FUNCTION_PROVIDER_TIMEOUT_MS)

    const init = fetchMock.mock.calls[0][1] as RequestInit
    expect(init.signal).toBe(controller.signal)
  })

  // ── The behaviour that must not change ──
  it('resolves with the parsed body when the function answers', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ success: true }))

    await expect(
      invokeFunction({ name: 'request-password-reset', body: { email: 'test@example.com' } }),
    ).resolves.toEqual({ success: true })
  })

  it('throws the message of the function when it answers with an error', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(
        { error: { code: 'INTERNAL_ERROR', message: 'Failed to send reset email' } },
        false,
        'Bad Request',
      ),
    )

    await expect(
      invokeFunction({ name: 'request-password-reset', body: { email: 'test@example.com' } }),
    ).rejects.toThrow('Failed to send reset email')
  })

  it('rethrows a network failure unchanged', async () => {
    fetchMock.mockRejectedValueOnce(new Error('Network error'))

    await expect(
      invokeFunction({ name: 'request-password-reset', body: { email: 'test@example.com' } }),
    ).rejects.toThrow('Network error')
  })

  it('refuses a function that needs a session when there is none', async () => {
    mockGetSession.mockResolvedValue({ data: { session: null } })

    await expect(
      invokeFunction({ name: 'request-password-reset', body: { email: 'test@example.com' } }),
    ).rejects.toThrow('Not authenticated')

    expect(fetchMock).not.toHaveBeenCalled()
  })
})
