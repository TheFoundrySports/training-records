/**
 * `?outcome=` helpers for the workouts list roll-outcome filter (issue #94).
 *
 * The BJJ dashboard drill-down links to `/workouts?outcome=<key>`, where the
 * key is one of the `bjj_roll_outcome` enum values. That enum is mirrored by
 * `BJJRollOutcomeSchema`, which is the only place the key list lives — this
 * module validates against it instead of duplicating the keys.
 */
import { BJJRollOutcomeSchema, type BJJRollOutcome } from '@/features/bjj/bjj.schema'

/** Query-string parameter that drives the roll-outcome filter. */
export const OUTCOME_PARAM = 'outcome'

/**
 * Read the roll outcome out of the URL search params.
 * A missing or unknown value means "no filter" — it is ignored silently
 * instead of raising an error, so a hand-edited URL never breaks the list.
 */
export function parseOutcomeFilter(searchParams: URLSearchParams): BJJRollOutcome | undefined {
  const raw = searchParams.get(OUTCOME_PARAM)
  if (!raw) return undefined

  const parsed = BJJRollOutcomeSchema.safeParse(raw)
  return parsed.success ? parsed.data : undefined
}

/** Copy of the search params without the roll-outcome filter. */
export function withoutOutcomeFilter(searchParams: URLSearchParams): URLSearchParams {
  const next = new URLSearchParams(searchParams)
  next.delete(OUTCOME_PARAM)
  return next
}
