/**
 * S5 — the reference catalog is applied by an idempotent, non-destructive
 * migration, while demo users and sample workouts stay in the local-only seed.
 *
 * Structural assertions on the SQL files — same pattern as the other
 * migration tests. Runtime idempotency is verified against the local database.
 */

import { readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, it, expect } from 'vitest'

const MIGRATIONS_DIR = resolve(__dirname, '../../../supabase/migrations')
const MIGRATION_FILE = '20261208000002_reference_catalog.sql'
const SEED_SQL_PATH = resolve(__dirname, '../../../supabase/seed.sql')

const CATALOG_TABLES = [
  'categories',
  'equipment',
  'exercises',
  'public_wods',
  'ai_settings',
  'bjj_techniques',
]

const migration = () => readFileSync(resolve(MIGRATIONS_DIR, MIGRATION_FILE), 'utf8')
const seed = () => readFileSync(SEED_SQL_PATH, 'utf8')

describe(`${MIGRATION_FILE} — reference catalog`, () => {
  it('sorts after every other migration', () => {
    const files = readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql')).sort()
    expect(files).toContain(MIGRATION_FILE)
    expect(files.indexOf(MIGRATION_FILE)).toBeGreaterThan(
      files.indexOf('20261208000001_invitations_drop_public_select.sql'),
    )
  })

  it.each(CATALOG_TABLES)('inserts into public.%s', (table) => {
    expect(migration()).toMatch(new RegExp(`insert into public\\.${table}\\s*\\(`, 'i'))
  })

  it('makes every insert a no-op on conflict (idempotent, never overwrites)', () => {
    const sql = migration()
    const inserts = sql.match(/^insert into /gim) ?? []
    const noOps = sql.match(/^on conflict do nothing;/gim) ?? []
    expect(inserts.length).toBe(CATALOG_TABLES.length)
    expect(noOps.length).toBe(inserts.length)
    // target-less: a targeted clause aborts on a clash with another unique key
    expect(sql).not.toMatch(/on\s+conflict\s*\(/i)
    expect(sql).not.toMatch(/do\s+update/i)
  })

  it('never deletes or modifies existing rows', () => {
    const sql = migration()
    expect(sql).not.toMatch(/^\s*(update|delete|truncate|drop|alter)\b/im)
  })

  it('inserts no demo users and no sample workouts', () => {
    const sql = migration()
    expect(sql).not.toMatch(/auth\.users/i)
    expect(sql).not.toMatch(/insert into public\.workouts/i)
    expect(sql).not.toMatch(/@example\.com/i)
  })
})

describe('seed.sql — local-only demo data', () => {
  it.each(CATALOG_TABLES)('no longer inserts into public.%s', (table) => {
    expect(seed()).not.toMatch(new RegExp(`insert into public\\.${table}\\b`, 'i'))
  })

  it('keeps the sample workouts', () => {
    expect(seed()).toMatch(/insert into public\.workouts/i)
  })
})
