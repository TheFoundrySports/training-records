import { useQuery } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { mapRow } from './mapRow'
import type { WorkoutType } from '../workout.types'
import type { BJJRollOutcome } from '@/features/bjj/bjj.schema'

export interface UseWorkoutsOptions {
  type?: WorkoutType | 'all'
  /** Keep only the workouts that have at least one roll with this outcome. */
  outcome?: BJJRollOutcome
}

/**
 * Ids of the workouts that have at least one roll with the given outcome.
 *
 * `public.workouts` has no outcome column — the roll outcome lives in
 * `public.bjj_roll_events`, so the roll rows are resolved first and the
 * workout query is restricted to the matching workout ids.
 *
 * Only `status = 'confirmed'` rolls count, which is what the dashboard
 * outcome tiles aggregate
 * (`supabase/migrations/20260615000001_bjj_dashboard_data_window_scoped.sql`).
 * The backfill migration inserts `status = 'proposed'` placeholder rows
 * with outcome 'neutral', so without this filter the drill-down would list
 * workouts the tile does not count.
 */
async function resolveWorkoutIdsByOutcome(outcome: BJJRollOutcome): Promise<string[]> {
  const { data, error } = await supabase
    .from('bjj_roll_events')
    .select('workout_id')
    .eq('outcome', outcome)
    .eq('status', 'confirmed')

  if (error) {
    throw {
      error: {
        code: error.code ?? 'UNKNOWN',
        message: error.message,
        details: error.details,
      },
    }
  }

  const ids = (data ?? []).map((row) => row.workout_id as string)
  return Array.from(new Set(ids))
}

export function useWorkouts(options: UseWorkoutsOptions = {}) {
  const { type, outcome } = options
  // The outcome is part of the key so a filtered list never reuses the
  // unfiltered cache entry (and the other way round).
  const queryKey = outcome ? ['workouts', type ?? 'all', outcome] : ['workouts', type ?? 'all']

  return useQuery({
    queryKey,
    queryFn: async () => {
      let workoutIds: string[] | undefined

      if (outcome) {
        workoutIds = await resolveWorkoutIdsByOutcome(outcome)
        // An empty `in` list is not a valid PostgREST filter, and there is
        // nothing to show anyway.
        if (workoutIds.length === 0) return []
      }

      let query = supabase.from('workouts').select('*').order('performed_at', { ascending: false })

      if (type && type !== 'all') {
        query = query.eq('type', type)
      }

      if (workoutIds) {
        query = query.in('id', workoutIds)
      }

      const { data, error } = await query

      if (error) {
        throw {
          error: {
            code: error.code ?? 'UNKNOWN',
            message: error.message,
            details: error.details,
          },
        }
      }

      return (data ?? []).map(mapRow)
    },
  })
}

export function useWorkout(id: string) {
  return useQuery({
    queryKey: ['workouts', id],
    queryFn: async () => {
      const { data, error } = await supabase.from('workouts').select('*').eq('id', id).single()

      if (error) {
        throw {
          error: {
            code: error.code ?? 'UNKNOWN',
            message: error.message,
            details: error.details,
          },
        }
      }

      if (!data) {
        throw {
          error: {
            code: 'NOT_FOUND',
            message: 'Workout not found',
            details: null,
          },
        }
      }

      return mapRow(data)
    },
    enabled: Boolean(id),
  })
}
