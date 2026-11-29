#!/usr/bin/env bash
# Deploy every Edge Function in supabase/functions to the linked Supabase project.
#
# Usage:
#   ./scripts/deploy-functions.sh            # deploy every function
#   ./scripts/deploy-functions.sh --dry-run  # print what would be deployed, deploy nothing
#   ./scripts/deploy-functions.sh --help
#
# The deploy targets the project linked with `supabase link`
# (supabase/.temp/project-ref). `--project-ref` is deliberately not used: the CLI
# rejects refs that are not `abcdefghijklmnopqrst` ("Invalid project ref format"),
# which breaks for refs containing digits, and the linked project is the same
# target `supabase functions list` uses.
#
# Removing a function that is deployed but no longer exists in this repo is not
# done here: run `supabase functions delete <name>` for that function.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
FUNCTIONS_DIR="$REPO_ROOT/supabase/functions"
PROJECT_REF_FILE="$REPO_ROOT/supabase/.temp/project-ref"

DRY_RUN=false

usage() {
  cat <<EOF
Usage: $(basename "$0") [--dry-run]

Deploys every function directory under supabase/functions to the linked Supabase project.

Options:
  --dry-run   Print the functions that would be deployed and exit without deploying.
  -h, --help  Show this help.
EOF
}

while [ $# -gt 0 ]; do
  case "$1" in
    --dry-run)
      DRY_RUN=true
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

# Function directories are the subdirectories of supabase/functions that hold an
# index.ts. Directories starting with "_" hold shared code, not a function.
list_functions() {
  local dir name
  for dir in "$FUNCTIONS_DIR"/*/; do
    [ -d "$dir" ] || continue
    name="$(basename "$dir")"
    case "$name" in
      _*) continue ;;
    esac
    if [ ! -f "$dir/index.ts" ]; then
      continue
    fi
    printf '%s\n' "$name"
  done
}

require_cli() {
  if ! command -v supabase >/dev/null 2>&1; then
    echo "ERROR: the Supabase CLI is not installed." >&2
    echo "  Install it with: npm install -g supabase" >&2
    echo "  Docs: https://supabase.com/docs/guides/cli" >&2
    exit 1
  fi
}

require_authentication() {
  local output
  if ! output="$(supabase projects list 2>&1)"; then
    echo "ERROR: the Supabase CLI is not authenticated (or the API is unreachable)." >&2
    printf '%s\n' "$output" | sed 's/^/  /' >&2
    echo "" >&2
    echo "  Run: supabase login" >&2
    echo "  or: export SUPABASE_ACCESS_TOKEN=<your personal access token>" >&2
    exit 1
  fi
}

describe_target() {
  if [ -f "$PROJECT_REF_FILE" ]; then
    echo "Target project: $(cat "$PROJECT_REF_FILE") (linked)"
  else
    echo "Target project: not linked — run: supabase link --project-ref <your-project-ref>"
  fi
}

FUNCTIONS=()
while IFS= read -r name; do
  if [ -n "$name" ]; then
    FUNCTIONS+=("$name")
  fi
done < <(list_functions)

if [ "${#FUNCTIONS[@]}" -eq 0 ]; then
  echo "ERROR: no function directories with an index.ts found under $FUNCTIONS_DIR." >&2
  exit 1
fi

echo "Functions to deploy (${#FUNCTIONS[@]}):"
for name in "${FUNCTIONS[@]}"; do
  echo "  - $name"
done
describe_target

if [ "$DRY_RUN" = true ]; then
  echo ""
  if ! command -v supabase >/dev/null 2>&1; then
    echo "WARNING: the Supabase CLI is not installed, so a real deploy would fail." >&2
  fi
  echo "Dry run: nothing was deployed."
  exit 0
fi

require_cli
require_authentication

if [ ! -f "$PROJECT_REF_FILE" ]; then
  echo "ERROR: no Supabase project is linked to this checkout." >&2
  echo "  Run: supabase link --project-ref <your-project-ref>" >&2
  exit 1
fi

cd "$REPO_ROOT"

failed=0
for name in "${FUNCTIONS[@]}"; do
  echo ""
  echo "==> Deploying $name"
  if ! supabase functions deploy "$name"; then
    echo "ERROR: failed to deploy $name" >&2
    failed=1
  fi
done

echo ""
if [ "$failed" -ne 0 ]; then
  echo "ERROR: one or more functions failed to deploy." >&2
  exit 1
fi

echo "Deployed ${#FUNCTIONS[@]} functions to the linked project."
