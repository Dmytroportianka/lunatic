#!/usr/bin/env bash
# Report whether this Lunatic clone can safely fast-forward to origin/main.
# This script never pulls, resets, stashes or changes local state.
set -euo pipefail

repo_dir="${1:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}"
cd "$repo_dir"

if ! git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  echo "NOT_A_GIT_CLONE $repo_dir"
  exit 2
fi

# Only tracked changes block a fast-forward. Ignored runtime data
# (provider keys, saved strategies and onboarding state) do not.
if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
  echo "LOCAL_CHANGES $(git rev-parse --short HEAD)"
  exit 3
fi

if ! git fetch --quiet origin main; then
  echo "FETCH_FAILED $(git rev-parse --short HEAD)"
  exit 4
fi

read -r ahead behind <<EOF
$(git rev-list --left-right --count HEAD...origin/main)
EOF

if [ "$ahead" -gt 0 ] && [ "$behind" -gt 0 ]; then
  echo "DIVERGED ahead=$ahead behind=$behind $(git rev-parse --short HEAD) $(git rev-parse --short origin/main)"
  exit 5
fi

if [ "$behind" -gt 0 ]; then
  echo "UPDATE_AVAILABLE behind=$behind $(git rev-parse --short HEAD) $(git rev-parse --short origin/main)"
  exit 0
fi

echo "UP_TO_DATE $(git rev-parse --short HEAD)"
