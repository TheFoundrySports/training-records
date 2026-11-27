import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation } from 'react-router'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { BeltProgressionPage } from './BeltProgressionPage'
import type { TechniqueLearningStatus } from '../types/technique-tracking.types'

// ── Mocks ─────────────────────────────────────────────────────────────────────
// Same mocking approach as the technique-tracking spec
// (`../__tests__/BeltProgressionPage.technique-tracking.test.tsx`): a fake
// Supabase client plus mocked data hooks, so the page renders deterministically.

const MOCK_USER_ID = '550e8400-e29b-41d4-a716-446655440000'

const { mockToggleItem } = vi.hoisted(() => ({ mockToggleItem: vi.fn() }))

function createMockThenable(data: unknown, error: unknown) {
  return {
    then: (resolve: (value: { data: unknown; error: unknown }) => unknown) => {
      resolve({ data, error })
      return createMockThenable(data, error) as unknown as Promise<unknown>
    },
    catch: () => createMockThenable(data, error) as unknown as Promise<unknown>,
  }
}

let mockProgressionData: Array<{
  id: string
  user_id: string
  belt_level: string
  section_id: string
  item_id: string
  is_complete: boolean
  completed_at: string | null
  technique_id: string | null
  created_at: string
  updated_at: string
}> = []

let mockUIStateData: Array<{ section_id: string; is_expanded: boolean }> = []

let mockTechniqueStatusData: TechniqueLearningStatus[] = []

let mockSuggestionData: Array<{
  technique_id: string
  bjj_techniques: { name: string; name_es: string | null }
  total_practices: number
  last_practiced_at: string
}> = []

vi.mock('@/lib/supabase', () => ({
  supabase: {
    from: vi.fn((table: string) => {
      if (table === 'belt_progression') {
        return {
          select: vi.fn(() => createMockThenable(mockProgressionData, null)),
          insert: vi.fn(() => ({ eq: vi.fn(() => createMockThenable(null, null)) })),
          upsert: vi.fn(() => ({ onConflict: vi.fn(() => createMockThenable(null, null)) })),
          delete: vi.fn(() => ({ eq: vi.fn(() => createMockThenable(null, null)) })),
        }
      }
      if (table === 'belt_progression_ui_state') {
        return {
          select: vi.fn(() => createMockThenable(mockUIStateData, null)),
        }
      }
      if (table === 'technique_learning_status') {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => createMockThenable(mockTechniqueStatusData, null)),
          })),
        }
      }
      if (table === 'technique_practice_log') {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              gte: vi.fn(() => ({
                order: vi.fn(() => ({
                  limit: vi.fn(() => createMockThenable(mockSuggestionData, null)),
                })),
              })),
            })),
          })),
        }
      }
      return {
        select: vi.fn(() => createMockThenable([], null)),
        insert: vi.fn(() => createMockThenable(null, null)),
      }
    }),
    auth: {
      getUser: vi.fn(() => Promise.resolve({ data: { user: { id: MOCK_USER_ID } } })),
    },
  },
}))

vi.mock('../hooks/useBeltProgression', () => ({
  useBeltProgression: vi.fn(),
}))

vi.mock('../hooks/useBeltProgressionUIState', () => ({
  useBeltProgressionUIState: vi.fn(),
}))

vi.mock('../hooks/useTechniqueLearningStatus', () => ({
  useTechniqueLearningStatus: vi.fn(),
}))

vi.mock('../hooks/useTechniqueSuggestions', () => ({
  useTechniqueSuggestions: vi.fn(),
}))

import { useBeltProgression } from '../hooks/useBeltProgression'
import { useBeltProgressionUIState } from '../hooks/useBeltProgressionUIState'
import { useTechniqueLearningStatus } from '../hooks/useTechniqueLearningStatus'
import { useTechniqueSuggestions } from '../hooks/useTechniqueSuggestions'

const mockProgressionHook = vi.mocked(useBeltProgression)
const mockUIStateHook = vi.mocked(useBeltProgressionUIState)
const mockStatusHook = vi.mocked(useTechniqueLearningStatus)
const mockSuggestionsHook = vi.mocked(useTechniqueSuggestions)

// ── Helpers ───────────────────────────────────────────────────────────────────

/**
 * Renders the current location so the tests can observe the URL after the
 * active-filter chip rewrites it.
 */
function LocationProbe() {
  const location = useLocation()
  return <div data-testid="location">{`${location.pathname}${location.search}`}</div>
}

function renderPage(initialEntry: string) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <BeltProgressionPage />
        <LocationProbe />
      </MemoryRouter>
    </QueryClientProvider>
  )
}

function currentLocation() {
  return screen.getByTestId('location').textContent
}

// ── Fixtures ──────────────────────────────────────────────────────────────────

const escapeStatus: TechniqueLearningStatus = {
  user_id: MOCK_USER_ID,
  technique_id: 't-escape',
  name: 'Escape de Montada',
  name_es: null,
  category: 'escape',
  total_practices: 7,
  required_practices: 10,
  is_learned: false,
  first_practiced_at: '2026-04-01T10:00:00.000Z',
  last_practiced_at: '2026-05-10T14:30:00.000Z',
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('BeltProgressionPage - category filter from the URL', () => {
  beforeEach(() => {
    mockProgressionData = []
    // The techniques section is expanded so the checklist items are reachable.
    mockUIStateData = [{ section_id: 'tecnicas', is_expanded: true }]
    mockTechniqueStatusData = []
    mockSuggestionData = []
    mockToggleItem.mockClear()
    vi.clearAllMocks()

    mockProgressionHook.mockReturnValue({
      progression: mockProgressionData.map((row) => ({
        id: row.id,
        userId: row.user_id,
        beltLevel: 'blue',
        sectionId: row.section_id,
        itemId: row.item_id,
        isComplete: row.is_complete,
        completedAt: row.completed_at,
        techniqueId: row.technique_id,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      })),
      isLoading: false,
      error: null,
      toggleItem: mockToggleItem,
      resetProgress: vi.fn(),
      isResetting: false,
    } as unknown as ReturnType<typeof useBeltProgression>)

    mockUIStateHook.mockReturnValue({
      uiState: mockUIStateData.map((row) => ({
        id: `ui-${row.section_id}`,
        userId: MOCK_USER_ID,
        beltLevel: 'blue',
        sectionId: row.section_id,
        isExpanded: row.is_expanded,
        updatedAt: '2026-05-10T14:30:00.000Z',
      })),
      isLoading: false,
      error: null,
      toggleSection: vi.fn(),
    } as unknown as ReturnType<typeof useBeltProgressionUIState>)

    mockStatusHook.mockReturnValue({
      data: mockTechniqueStatusData,
      isLoading: false,
      error: null,
    } as unknown as ReturnType<typeof useTechniqueLearningStatus>)

    mockSuggestionsHook.mockReturnValue({
      data: [],
      isLoading: false,
      error: null,
    } as unknown as ReturnType<typeof useTechniqueSuggestions>)
  })

  it('filters the checklist to the category carried by the URL', () => {
    renderPage('/bjj/blue-belt-progression?category=escape')

    // Techniques of the requested category are rendered.
    expect(screen.getByText('Escape de Montada')).toBeInTheDocument()
    expect(screen.getByText('Escape de Triángulo')).toBeInTheDocument()

    // Techniques of the other categories are gone.
    expect(screen.queryByText('Double Leg')).not.toBeInTheDocument()
    expect(screen.queryByText('Triángulo')).not.toBeInTheDocument()
    expect(screen.queryByText('Guardia Cerrada')).not.toBeInTheDocument()

    // Items that belong to no category are excluded while a filter is active.
    expect(
      screen.queryByText('Conocer la jerarquía de las posiciones y cómo transicionar en ellas')
    ).not.toBeInTheDocument()

    // Sections left without items are dropped (the informational "pilares" one).
    expect(screen.queryByText('Ponte de pie.')).not.toBeInTheDocument()
    expect(screen.queryByText('1. Pilares del JiuJitsu')).not.toBeInTheDocument()
  })

  it('shows the active filter so the user can see and clear it', () => {
    renderPage('/bjj/blue-belt-progression?category=escape')

    const chip = screen.getByRole('button', { name: /escapes y salidas/i })
    expect(chip).toBeInTheDocument()
    expect(chip).toHaveAttribute('aria-pressed', 'true')
  })

  it('clears the category param from the URL and restores the full list', async () => {
    const user = userEvent.setup()
    renderPage('/bjj/blue-belt-progression?category=escape')

    expect(currentLocation()).toBe('/bjj/blue-belt-progression?category=escape')

    await user.click(screen.getByRole('button', { name: /escapes y salida/i }))

    expect(currentLocation()).toBe('/bjj/blue-belt-progression')
    expect(screen.queryByRole('button', { name: /escapes y salida/i })).not.toBeInTheDocument()

    // The unfiltered list is back.
    expect(screen.getByText('Double Leg')).toBeInTheDocument()
    expect(screen.getByText('Escape de Montada')).toBeInTheDocument()
    expect(screen.getByText('Ponte de pie.')).toBeInTheDocument()
  })

  it('ignores an unknown category: full list, no chip, no crash', () => {
    renderPage('/bjj/blue-belt-progression?category=not-a-category')

    expect(screen.getByText('Double Leg')).toBeInTheDocument()
    expect(screen.getByText('Escape de Montada')).toBeInTheDocument()
    expect(screen.getByText('Ponte de pie.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /quitar filtro/i })).not.toBeInTheDocument()
  })

  it('renders the full list and no chip when the URL carries no category', () => {
    renderPage('/bjj/blue-belt-progression')

    expect(screen.getByText('Double Leg')).toBeInTheDocument()
    expect(screen.getByText('Escape de Montada')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /quitar filtro/i })).not.toBeInTheDocument()
  })

  it('shows an empty state when the filtered category has no techniques', () => {
    renderPage('/bjj/blue-belt-progression?category=other')

    // `other` is a canonical category but no belt requirement carries it.
    expect(screen.getByText(/no hay técnicas/i)).toBeInTheDocument()
    expect(screen.queryByText('Double Leg')).not.toBeInTheDocument()

    // The filter chip is still shown, so the user can get back to the full list.
    expect(screen.getByRole('button', { name: /otros/i })).toBeInTheDocument()
  })

  it('keeps the global progress bar counting the whole belt, not the filtered subset', () => {
    renderPage('/bjj/blue-belt-progression?category=escape')

    // 43 = TOTAL_CHECKABLE_ITEMS for the whole belt.
    expect(screen.getByText('0/43')).toBeInTheDocument()
  })

  it('keeps the item toggles working for the filtered techniques', async () => {
    const user = userEvent.setup()
    renderPage('/bjj/blue-belt-progression?category=escape')

    await user.click(screen.getByRole('checkbox', { name: 'Escape de Montada' }))

    expect(mockToggleItem).toHaveBeenCalledWith({
      sectionId: 'tecnicas',
      itemId: 'tecnicas-escapes-0',
      isComplete: true,
    })
  })

  it('keeps the practice badges working for the filtered techniques', () => {
    mockTechniqueStatusData = [escapeStatus]
    mockStatusHook.mockReturnValue({
      data: mockTechniqueStatusData,
      isLoading: false,
      error: null,
    } as unknown as ReturnType<typeof useTechniqueLearningStatus>)

    renderPage('/bjj/blue-belt-progression?category=escape')

    expect(
      screen.getByRole('button', { name: /Escape de Montada practiced 7 out of 10 times/ })
    ).toBeInTheDocument()
  })
})
