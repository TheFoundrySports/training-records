#!/usr/bin/env bash
# Apply the pending database migrations to the linked Supabase project.
#
# Usage:
#   ./scripts/deploy-db.sh            # show the pending migrations, then confirm
#   ./scripts/deploy-db.sh --yes      # skip the confirmation prompt (CI)
#   ./scripts/deploy-db.sh --help
#
# Guardrails:
#   - Refuses to run when the Supabase CLI is not installed.
#   - Refuses to run when this checkout is not linked to a project
#     (supabase/.temp/project-ref is missing).
#   - Refuses to run when supabase/migrations has uncommitted files or
#     git-ignored .sql migrations, so production and the repository cannot
#     drift apart.
#   - The preview only lists the pending migrations; this script does NOT
#     inspect their SQL. A destructive statement WILL drop production data:
#     open and read each listed file under supabase/migrations before
#     confirming.
#   - The confirmation requires typing the target project ref.
#   - Right before the push, the project ref and committed migrations are
#     re-checked against the preview; any change aborts without pushing.
#   - Residual race: a migration changed while `supabase db push` itself runs
#     is still applied — the CLI offers no lock.
#
# Docs: https://supabase.com/docs/guides/deployment/database-migrations

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
MIGRATIONS_DIR="$REPO_ROOT/supabase/migrations"
PROJECT_REF_FILE="$REPO_ROOT/supabase/.temp/project-ref"

ASSUME_YES=false
PROJECT_REF=""

usage() {
  cat <<EOF
Usage: $(basename "$0") [--yes]

Applies the pending migrations under supabase/migrations to the linked Supabase project.

The pending migrations are always listed first, but their SQL is not inspected:
open and read each listed file under supabase/migrations before confirming,
since a destructive statement drops production data. Applying needs an explicit
confirmation: type the target project ref, or pass --yes when there is no
terminal (CI).

Options:
  --yes      Apply without the interactive confirmation.
  -h, --help Show this help.
EOF
}

while [ $# -gt 0 ]; do
  case "$1" in
    --yes)
      ASSUME_YES=true
      shift
      ;;
    -h | --help)
      usage
      exit 0
      ;;
    *)
      echo "Unknown argument: $1" >&2
      usage >&2
      exit 2
      ;;
  esac
done

require_cli() {
  if ! command -v supabase >/dev/null 2>&1; then
    echo "ERROR: the Supabase CLI is not installed." >&2
    echo "  Install it with: npm install -g supabase" >&2
    echo "  Docs: https://supabase.com/docs/guides/cli" >&2
    exit 1
  fi
}

require_linked_project() {
  if [ ! -f "$PROJECT_REF_FILE" ]; then
    echo "ERROR: no Supabase project is linked to this checkout." >&2
    echo "  Expected the project ref at: $PROJECT_REF_FILE" >&2
    echo "  Run: supabase link --project-ref <your-project-ref>" >&2
    exit 1
  fi

  PROJECT_REF="$(tr -d '[:space:]' <"$PROJECT_REF_FILE")"
  if [ -z "$PROJECT_REF" ]; then
    echo "ERROR: the linked project ref is empty ($PROJECT_REF_FILE)." >&2
    exit 1
  fi
}

require_migrations_dir() {
  if [ ! -d "$MIGRATIONS_DIR" ]; then
    echo "ERROR: no migrations directory at $MIGRATIONS_DIR." >&2
    exit 1
  fi
}

require_committed_migrations() {
  local changes
  if ! changes="$(git -C "$REPO_ROOT" status --porcelain -- supabase/migrations 2>&1)"; then
    echo "ERROR: cannot read the git status of supabase/migrations." >&2
    printf '%s\n' "$changes" | sed 's/^/  /' >&2
    echo "  Run this from a git checkout of the repository." >&2
    exit 1
  fi

  if [ -n "$changes" ]; then
    echo "ERROR: supabase/migrations has uncommitted changes." >&2
    printf '%s\n' "$changes" | sed 's/^/  /' >&2
    echo "  Commit them first: a migration that was never committed leaves" >&2
    echo "  production and the repository out of sync." >&2
    exit 1
  fi

  # `git status --porcelain` hides ignored files, but the CLI still applies
  # ignored .sql migrations. Other ignored artifacts (.DS_Store, notes) are
  # never applied, so they are not reported. A trailing `"` covers git's
  # quoting of unusual file names.
  local ignored
  if ! ignored="$(git -C "$REPO_ROOT" ls-files --others --ignored --exclude-standard -- supabase/migrations 2>&1)"; then
    echo "ERROR: cannot list the git-ignored files of supabase/migrations." >&2
    printf '%s\n' "$ignored" | sed 's/^/  /' >&2
    exit 1
  fi

  ignored="$(printf '%s\n' "$ignored" | grep -E '\.sql"?$' || true)"
  if [ -n "$ignored" ]; then
    echo "ERROR: supabase/migrations has git-ignored SQL migrations." >&2
    printf '%s\n' "$ignored" | sed 's/^/  /' >&2
    echo "  The CLI would apply them although they are not in the repository;" >&2
    echo "  commit or remove them first." >&2
    exit 1
  fi
}

migrations_fingerprint() {
  git -C "$REPO_ROOT" rev-parse --verify --quiet "HEAD:supabase/migrations" 2>/dev/null || echo none
}

require_unchanged_since_preview() {
  local current_ref=""
  if [ -f "$PROJECT_REF_FILE" ]; then
    current_ref="$(tr -d '[:space:]' <"$PROJECT_REF_FILE")"
  fi
  if [ "$current_ref" != "$PROJECT_REF" ]; then
    echo "ERROR: the linked project changed after the preview (was $PROJECT_REF, now ${current_ref:-none}) — nothing was applied." >&2
    exit 1
  fi

  require_committed_migrations

  if [ "$(migrations_fingerprint)" != "$MIGRATIONS_FINGERPRINT" ]; then
    echo "ERROR: the committed migrations changed after the preview — nothing was applied." >&2
    echo "  Re-run the script to review the new pending migrations." >&2
    exit 1
  fi
}

confirm() {
  if [ "$ASSUME_YES" = true ]; then
    echo "--yes was given: applying without an interactive confirmation."
    return 0
  fi

  if [ ! -t 0 ]; then
    echo "ERROR: refusing to apply migrations without a confirmation." >&2
    echo "  stdin is not a terminal, so the project ref cannot be typed." >&2
    echo "  Re-run with --yes if that is really intended." >&2
    exit 1
  fi

  local answer
  printf 'Type the project ref to confirm (%s): ' "$PROJECT_REF" >&2
  read -r answer || answer=""
  if [ "$answer" != "$PROJECT_REF" ]; then
    echo "ERROR: the confirmation did not match the project ref — nothing was applied." >&2
    exit 1
  fi
}

require_cli
require_linked_project
require_migrations_dir
require_committed_migrations
MIGRATIONS_FINGERPRINT="$(migrations_fingerprint)"

# The CLI reads the link (supabase/.temp/project-ref) from its working
# directory, so it has to run in the repository root.
cd "$REPO_ROOT"

echo "Repository: $REPO_ROOT"
echo "Target project: $PROJECT_REF"
echo ""
echo "==> Pending migrations (supabase migration list --linked)"
if ! supabase migration list --linked; then
  echo "ERROR: failed to list the pending migrations." >&2
  exit 1
fi

echo ""
confirm
require_unchanged_since_preview

echo ""
echo "==> Applying the pending migrations (supabase db push --linked)"
if ! supabase db push --linked $([ "$ASSUME_YES" = true ] && echo --yes); then
  echo "ERROR: failed to apply the migrations to $PROJECT_REF." >&2
  exit 1
fi

echo ""
echo "Migrations applied to $PROJECT_REF."
