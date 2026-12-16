/**
 * Behaviour tests for scripts/deploy-db.sh — S4, "a guarded production
 * migration path exists".
 *
 * The script is driven as a child process with a stub `supabase` executable
 * first on PATH. The stub records every invocation, in order, and prints
 * canned output, so these tests assert what the script actually asked the CLI
 * to do — and in which order — instead of only what it printed.
 *
 * The script resolves its repository root from its own location (the
 * convention of the other scripts in scripts/), so the test runs it from a
 * scratch checkout that symlinks the real script in. The real checkout is
 * never used: on this machine it is linked to a hosted project.
 */

import { spawn, spawnSync } from 'node:child_process'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

const REPO_ROOT = resolve(__dirname, '../../..')
const SCRIPT_PATH = resolve(REPO_ROOT, 'scripts/deploy-db.sh')

const PROJECT_REF = 'abcdefghijklmnopqrst'
const PENDING_MIGRATION = '20260101000001_add_widget.sql'
const PROMPT_MARKER = 'Type the project ref'
const HAS_TERMINAL_TOOL = existsSync('/usr/bin/script') || existsSync('/bin/script')

/** Fake Supabase CLI: records every call, prints canned output, never uses the network. */
const STUB_CLI = `#!/usr/bin/env bash
# Stub Supabase CLI used by the scripts/deploy-db.sh tests.
set -uo pipefail

printf '%s\\n' "$*" >> "$SUPABASE_STUB_LOG"

case "\${1:-} \${2:-}" in
  "migration list")
    # Optional hook: simulates a change made while the preview is shown.
    if [ -n "\${SUPABASE_STUB_ON_LIST:-}" ]; then bash -c "$SUPABASE_STUB_ON_LIST"; fi
    echo "Migrations to be applied:"
    echo "  ${PENDING_MIGRATION}"
    echo "  20260101000002_add_gadget.sql"
    ;;
  "db push")
    echo "Applying migration ${PENDING_MIGRATION}"
    ;;
  "db reset")
    echo "STUB: db reset must never be called" >&2
    exit 1
    ;;
  "--version " | "version ")
    echo "1.99.0"
    ;;
  *)
    echo "STUB: unexpected supabase invocation: $*" >&2
    exit 1
    ;;
esac
`

interface Scratch {
  /** Root of the scratch checkout the script is run from. */
  root: string
  /** Directory holding the stub `supabase` executable. */
  stubDir: string
  /** File the stub appends one line per invocation to. */
  logPath: string
}

interface RunResult {
  code: number | null
  stdout: string
  stderr: string
}

const scratchRoots: string[] = []

afterEach(() => {
  while (scratchRoots.length > 0) {
    const root = scratchRoots.pop()
    if (root) {
      rmSync(root, { recursive: true, force: true })
    }
  }
})

function git(cwd: string, args: string[]): void {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8' })
  if (result.status !== 0) {
    throw new Error(`git ${args.join(' ')} failed: ${result.stderr || result.stdout}`)
  }
}

function resolveBash(): string {
  const result = spawnSync('bash', ['-c', 'command -v bash'], { encoding: 'utf8' })
  const path = result.stdout.trim()
  return path.length > 0 ? path : '/bin/bash'
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`
}

/**
 * PATH without any directory that holds a `supabase` executable, so the
 * "CLI is missing" case cannot fall through to the real one.
 */
function pathWithoutSupabase(): string {
  const directories = (process.env.PATH ?? '').split(':').filter(Boolean)
  return directories.filter((dir) => !existsSync(join(dir, 'supabase'))).join(':')
}

function createScratch(
  options: { linked?: boolean; dirty?: boolean; ignored?: boolean; ignoredArtifact?: boolean } = {},
): Scratch {
  if (!existsSync(SCRIPT_PATH)) {
    throw new Error(
      `scripts/deploy-db.sh is missing at ${SCRIPT_PATH}. The RED test must fail before the script exists.`,
    )
  }

  const root = mkdtempSync(join(tmpdir(), 'deploy-db-test-'))
  scratchRoots.push(root)

  mkdirSync(join(root, 'scripts'), { recursive: true })
  mkdirSync(join(root, 'bin'), { recursive: true })
  mkdirSync(join(root, 'supabase', 'migrations'), { recursive: true })

  symlinkSync(SCRIPT_PATH, join(root, 'scripts', 'deploy-db.sh'))
  writeFileSync(join(root, 'supabase', 'migrations', '20260101000000_base.sql'), '-- scratch\n')

  // supabase/.temp/ is ignored on purpose (it holds the link) and must not
  // trip the ignored-migrations guard; *.local.sql stands in for any ignore rule.
  writeFileSync(join(root, '.gitignore'), 'supabase/.temp/\n*.local.sql\n.DS_Store\n*.local.md\n')

  git(root, ['init', '--quiet'])
  git(root, ['config', 'user.email', 'deploy-db-test@example.com'])
  git(root, ['config', 'user.name', 'Deploy DB Test'])
  git(root, ['config', 'commit.gpgsign', 'false'])
  git(root, ['add', 'supabase/migrations'])
  git(root, ['commit', '--quiet', '-m', 'scratch migrations'])

  if (options.dirty) {
    writeFileSync(
      join(root, 'supabase', 'migrations', '20260101000009_uncommitted.sql'),
      '-- never committed\n',
    )
  }

  if (options.ignored) {
    writeFileSync(
      join(root, 'supabase', 'migrations', '20260101000008_hidden.local.sql'),
      '-- ignored by git, still discovered by the CLI\n',
    )
  }

  if (options.ignoredArtifact) {
    // Ignored, but not SQL: the CLI never applies these.
    writeFileSync(join(root, 'supabase', 'migrations', '.DS_Store'), 'finder\n')
    writeFileSync(join(root, 'supabase', 'migrations', 'notes.local.md'), '# notes\n')
  }

  if (options.linked !== false) {
    mkdirSync(join(root, 'supabase', '.temp'), { recursive: true })
    writeFileSync(join(root, 'supabase', '.temp', 'project-ref'), `${PROJECT_REF}\n`)
  }

  const stubPath = join(root, 'bin', 'supabase')
  writeFileSync(stubPath, STUB_CLI)
  chmodSync(stubPath, 0o755)

  return { root, stubDir: join(root, 'bin'), logPath: join(root, 'supabase-cli.log') }
}

function readStubLog(scratch: Scratch): string[] {
  if (!existsSync(scratch.logPath)) {
    return []
  }
  return readFileSync(scratch.logPath, 'utf8')
    .split('\n')
    .filter((line) => line.length > 0)
}

function runScript(
  scratch: Scratch,
  args: string[],
  extraEnv: NodeJS.ProcessEnv = {},
): Promise<RunResult> {
  const script = join(scratch.root, 'scripts', 'deploy-db.sh')
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    PATH: `${scratch.stubDir}:${process.env.PATH ?? ''}`,
    SUPABASE_STUB_LOG: scratch.logPath,
    ...extraEnv,
  }

  return new Promise((resolveRun) => {
    const child = spawn(resolveBash(), [script, ...args], {
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => {
      stdout += chunk
    })
    child.stderr.on('data', (chunk: string) => {
      stderr += chunk
    })
    child.on('close', (code) => {
      resolveRun({ code, stdout, stderr })
    })
    // No terminal, and no input: this is the CI case.
    child.stdin.end()
  })
}

/**
 * Runs the script with a pseudo terminal on stdin, so it takes its
 * interactive branch, and types `answer` at the prompt.
 */
function runScriptInTerminal(
  scratch: Scratch,
  args: string[],
  answer: string,
): Promise<RunResult> {
  const script = join(scratch.root, 'scripts', 'deploy-db.sh')
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    PATH: `${scratch.stubDir}:${process.env.PATH ?? ''}`,
    SUPABASE_STUB_LOG: scratch.logPath,
  }

  // `script` does not reliably propagate the child's exit status (notably on
  // macOS), so the wrapped command records its own status in a file.
  const statusPath = join(scratch.root, 'terminal-status')
  rmSync(statusPath, { force: true })
  const command = [script, ...args].map(shellQuote).join(' ')
  const inner = `bash ${command}; echo $? > ${shellQuote(statusPath)}`
  const terminal =
    process.platform === 'darwin'
      ? `script -q /dev/null bash -c ${shellQuote(inner)}`
      : `script -q -e -c ${shellQuote(inner)} /dev/null`
  // The sleep keeps the pipe open: the pseudo terminal drops what it received
  // when the writing end closes, and the script only reads the answer after
  // it has printed the pending migrations.
  const pipeline = `{ printf '%s\\n' ${shellQuote(answer)}; sleep 2; } | ${terminal}`

  return new Promise((resolveRun) => {
    const child = spawn('sh', ['-c', pipeline], { env, stdio: ['ignore', 'pipe', 'pipe'] })
    let stdout = ''
    let stderr = ''
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => {
      stdout += chunk
    })
    child.stderr.on('data', (chunk: string) => {
      stderr += chunk
    })
    child.on('close', () => {
      const status = existsSync(statusPath) ? readFileSync(statusPath, 'utf8').trim() : ''
      resolveRun({ code: status === '' ? null : Number(status), stdout, stderr })
    })
  })
}

describe('scripts/deploy-db.sh — guarded production migration path', () => {
  it('refuses to apply anything when it is not interactive and --yes is missing', async () => {
    const scratch = createScratch()

    const result = await runScript(scratch, [])

    expect(result.code).not.toBe(0)
    expect(result.stderr).toMatch(/confirm/i)
    expect(readStubLog(scratch).filter((call) => call.includes('db push'))).toHaveLength(0)
  })

  it('applies the pending migrations with --yes, after showing them', async () => {
    const scratch = createScratch()

    const result = await runScript(scratch, ['--yes'])
    const calls = readStubLog(scratch)

    expect(result.code).toBe(0)
    expect(calls).toContain('migration list --linked')
    expect(calls.filter((call) => call.includes('db push'))).toEqual(['db push --linked --yes'])
    expect(calls.filter((call) => call.includes('db reset'))).toHaveLength(0)
    expect(calls.indexOf('migration list --linked')).toBeLessThan(calls.indexOf('db push --linked --yes'))
    expect(result.stdout).toContain(PENDING_MIGRATION)
    expect(result.stdout).toContain(PROJECT_REF)
  })

  it('never asks the CLI for a destructive command', () => {
    const code = readFileSync(SCRIPT_PATH, 'utf8')
      .split('\n')
      .filter((line) => !line.trim().startsWith('#'))
      .join('\n')

    expect(code).not.toMatch(/db\s+reset/)
    expect(code).not.toMatch(/supabase\s+db\s+push(?!.*--linked)/)
    expect(code).not.toMatch(/drop\s+table|truncate/i)
  })

  it('fails loudly when the checkout is not linked to a project', async () => {
    const scratch = createScratch({ linked: false })

    const result = await runScript(scratch, ['--yes'])

    expect(result.code).not.toBe(0)
    expect(result.stderr).toMatch(/no Supabase project is linked/i)
    expect(result.stderr).toMatch(/supabase link --project-ref/)
    expect(readStubLog(scratch).filter((call) => call.includes('db push'))).toHaveLength(0)
  })

  it('fails with a clear message when the Supabase CLI is missing', async () => {
    const scratch = createScratch()

    const result = await runScript(scratch, ['--yes'], { PATH: pathWithoutSupabase() })

    expect(result.code).not.toBe(0)
    expect(result.stderr).toMatch(/Supabase CLI is not installed/i)
    expect(readStubLog(scratch).filter((call) => call.includes('db push'))).toHaveLength(0)
  })

  it('refuses to run when supabase/migrations has uncommitted changes', async () => {
    const scratch = createScratch({ dirty: true })

    const result = await runScript(scratch, ['--yes'])

    expect(result.code).not.toBe(0)
    expect(result.stderr).toMatch(/uncommitted/i)
    expect(readStubLog(scratch).filter((call) => call.includes('db push'))).toHaveLength(0)
  })

  it('refuses to run when supabase/migrations holds a git-ignored SQL migration', async () => {
    const scratch = createScratch({ ignored: true, ignoredArtifact: true })

    const result = await runScript(scratch, ['--yes'])

    expect(result.code).not.toBe(0)
    expect(result.stderr).toMatch(/ERROR: supabase\/migrations has git-ignored SQL migrations/)
    expect(result.stderr).toContain('20260101000008_hidden.local.sql')
    expect(result.stderr).not.toContain('notes.local.md')
    expect(readStubLog(scratch)).toEqual([])
  })

  it('does not let a git-ignored non-SQL artifact block the deploy', async () => {
    const scratch = createScratch({ ignoredArtifact: true })

    const result = await runScript(scratch, ['--yes'])

    expect(result.code).toBe(0)
    expect(readStubLog(scratch)).toContain('db push --linked --yes')
  })

  it('prints the usage and applies nothing for --help', async () => {
    const scratch = createScratch()

    const result = await runScript(scratch, ['--help'])

    expect(result.code).toBe(0)
    expect(result.stdout).toMatch(/Usage:/)
    expect(readStubLog(scratch).filter((call) => call.includes('db push'))).toHaveLength(0)
  })

  it.each([
    ['the linked project ref changes', `echo zyxwvutsrqponmlkjihg > supabase/.temp/project-ref`],
    ['an uncommitted migration appears', `echo '-- late' > supabase/migrations/20260101000010_late.sql`],
    ['an ignored migration appears', `echo '-- late' > supabase/migrations/20260101000010_late.local.sql`],
    [
      'a new migration is committed',
      `echo '-- late' > supabase/migrations/20260101000010_late.sql && git add supabase/migrations && git commit --quiet -m late`,
    ],
  ])('refuses to push when %s after the preview', async (_label, hook) => {
    const scratch = createScratch()

    const result = await runScript(scratch, ['--yes'], {
      SUPABASE_STUB_ON_LIST: `cd ${shellQuote(scratch.root)} && ${hook}`,
    })

    expect(result.code).not.toBe(0)
    expect(result.stderr).toMatch(/ERROR/)
    expect(readStubLog(scratch)).toContain('migration list --linked')
    expect(readStubLog(scratch).filter((call) => call.includes('db push'))).toHaveLength(0)
  })

  it.skipIf(!HAS_TERMINAL_TOOL)('needs the project ref, not a bare y, when interactive', async () => {
    const scratch = createScratch()

    const refused = await runScriptInTerminal(scratch, [], 'y')

    // A pseudo terminal exists here, so a missing prompt is a failure, not a skip.
    expect(`${refused.stdout}${refused.stderr}`).toContain(PROMPT_MARKER)
    expect(refused.code).toBe(1)
    expect(readStubLog(scratch).filter((call) => call.includes('db push'))).toHaveLength(0)

    const accepted = await runScriptInTerminal(scratch, [], PROJECT_REF)

    expect(accepted.code).toBe(0)
    expect(readStubLog(scratch).filter((call) => call.includes('db push'))).toEqual([
      'db push --linked',
    ])
  })
})
