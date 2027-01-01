#!/usr/bin/env bash
#
# publish.sh — the "Publish" step of actions/release.
#
# Creates the GitHub Release of TAG, or updates it on a re-run. Its notes are
# the release PR's description — the AI summary above the git-cliff changelog,
# as actions/auto-pr wrote it — else git-cliff's changelog since the previous
# vX.Y.Z (scripts/changelog.mjs).
#
# A release of listed packages (.github/release-packages.json) has one GitHub
# Release per package instead. The PR's description covers them all, so the
# notes are that package's own changelog (scripts/release-plan.mjs --notes).
#
# Env: GH_TOKEN, GH_REPO, PR_BODY, TAG, PACKAGES (release.sh's outputs), plus the
# runner's RUNNER_TEMP. Needs the package installed (git-cliff).
set -euo pipefail

ci_root="$(dirname "${BASH_SOURCE[0]}")/../.."
notes="$RUNNER_TEMP/release-notes.md"

# range_of TAG PREFIX — from the previous PREFIX X.Y.Z tag (a moving major tag
# does not match) to TAG; TAG alone for a first release.
range_of() {
  local previous
  if previous="$(git describe --tags --abbrev=0 --match "$2[0-9]*.[0-9]*.[0-9]*" "$1^" 2>/dev/null)"; then
    echo "$previous..$1"
  else
    echo "$1"
  fi
}

# publish TAG — its GitHub Release, with the notes in $notes.
publish() {
  if gh release view "$1" >/dev/null 2>&1; then
    gh release edit "$1" --title "$1" --notes-file "$notes" >/dev/null
    echo "::notice::Updated the GitHub Release $1."
  else
    gh release create "$1" --verify-tag --title "$1" --notes-file "$notes" >/dev/null
    echo "::notice::Published the GitHub Release $1."
  fi
}

mapfile -t packages < <(jq -r '.[] | select(.name != "") | "\(.name) \(.tag)"' <<< "${PACKAGES:-[]}")
if [ ${#packages[@]} -gt 0 ]; then
  for package in "${packages[@]}"; do
    read -r name tag <<< "$package"
    node "$ci_root/scripts/release-plan.mjs" --notes "$name" "$(range_of "$tag" "$name-v")" > "$notes"
    publish "$tag"
  done
  exit 0
fi

if [ -n "${PR_BODY//[[:space:]]/}" ]; then
  printf '%s\n' "$PR_BODY" > "$notes"
else
  node "$ci_root/scripts/changelog.mjs" "$(range_of "$TAG" v)" > "$notes"
fi
publish "$TAG"
