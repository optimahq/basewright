#!/usr/bin/env bash
#
# release.sh — the "Version and tag" step of actions/release.
#
# A release is vX.Y.Z, or one <name>-vX.Y.Z per package in a repo that lists
# them in .github/release-packages.json. Both go the same way: RELEASES is a
# JSON list, with one entry in the first case (scripts/release-plan.mjs --json).
#
# A re-run first: when the tags the PR title names exist and contain the PR's
# head, they are the output and only a missing or older major tag is pushed (see
# below). (git-cliff starts from the newest version tag in the repo, reachable
# or not, so it would find nothing to release here.) Otherwise recomputes the
# release title on the checked-out head (scripts/release-title.mjs, git-cliff):
# it must equal the PR's title, which the PR check held to the same computation.
# A `chore(release): …` commit bumps every released package.json, the ranges
# between them and the lockfile, and the tags go on that commit; without a
# package.json, on the head itself. Main and dev (both fast-forwarded to that
# commit), the tags and the moving major tags (vX, or <name>-vX for a package
# that asks for one: what callers pin) are pushed in one atomic push: when main
# or dev moved meanwhile it is rejected and nothing is left half done. Main and
# dev end on the same commit, so the next release PR starts from the release.
# git-cliff and publish.sh match X.Y.Z only, so a major tag never ends a
# changelog range. Writes to GITHUB_OUTPUT:
#   tag       vX.Y.Z; not set for a release of listed packages
#   sha       the commit the tags point at
#   packages  [{ name, path, version, tag }], in publishing order
#
# Env: PR_TITLE, HEAD_SHA (the checked-out PR head). Needs this package
# installed (git-cliff).
set -euo pipefail

ci_root="$(dirname "${BASH_SOURCE[0]}")/../.."
dev="${AUTO_BASE_BRANCH:?}"
main="${AUTO_RELEASE_BRANCH:?}"

# output RELEASES SHA
output() {
  {
    echo "tag=$(jq -r '.[] | select(.name == "") | .tag' <<< "$1")"
    echo "sha=$2"
    echo "packages=$(jq -c 'map({name, path, version, tag})' <<< "$1")"
  } >> "$GITHUB_OUTPUT"
}

commit_of() { git rev-parse -q --verify "refs/tags/$1^{commit}" || true; }

named="$(node "$ci_root/scripts/release-title.mjs" --releases-of "$PR_TITLE")"
mapfile -t tags < <(jq -r '.[].tag' <<< "$named")
missing=()
for tag in "${tags[@]}"; do
  [ -n "$(commit_of "$tag")" ] || missing+=("$tag")
done

if [ ${#tags[@]} -gt 0 ] && [ ${#missing[@]} -eq 0 ]; then
  for tag in "${tags[@]}"; do
    if ! git merge-base --is-ancestor "$HEAD_SHA" "$(commit_of "$tag")"; then
      echo "::error::$tag already exists and does not contain the PR's head ($HEAD_SHA): it was released from something else."
      exit 1
    fi
  done
  output "$named" "$(commit_of "${tags[0]}")"
  while read -r tag major; do
    sha="$(commit_of "$tag")"
    echo "::notice::$tag already exists ($sha); not tagging again."
    [ -n "$major" ] || continue
    # The major tag catches up when it is missing or behind, never moves back.
    current="$(commit_of "$major")"
    if [ "$current" != "$sha" ] && { [ -z "$current" ] || git merge-base --is-ancestor "$current" "$sha"; }; then
      git push --quiet --force origin "$sha:refs/tags/$major"
      echo "::notice::Moved $major to $tag ($sha)."
    fi
  done < <(jq -r '.[] | "\(.tag) \(.major)"' <<< "$named")
  exit 0
fi
# The tags of a release are pushed together, so a part of them is not one.
if [ ${#missing[@]} -lt ${#tags[@]} ]; then
  echo "::error::Some tags of '$PR_TITLE' already exist, but not ${missing[*]}: they were not pushed by this release. Nothing was released."
  exit 1
fi

title="$(node "$ci_root/scripts/release-title.mjs")"
if [ -z "$title" ]; then
  echo "::error::There is no Conventional Commit on '$dev' since the last release: nothing to release."
  exit 1
fi
if [ "$title" != "$PR_TITLE" ]; then
  echo "::error::The release PR is titled '$PR_TITLE', but its head computes '$title'. Nothing was released."
  exit 1
fi
releases="$(node "$ci_root/scripts/release-plan.mjs" --json)"

git config user.name 'github-actions[bot]'
git config user.email '41898282+github-actions[bot]@users.noreply.github.com'

if jq -e '.[0].name != ""' <<< "$releases" >/dev/null; then
  bumped="$(node "$ci_root/scripts/bump-packages.mjs" "$releases")"
  while read -r file; do
    if [ -n "$file" ]; then git add -- "$file"; fi
  done <<< "$bumped"
# A repo without package.json (Go, Python, docs, …) is released tag-only.
elif [ -f package.json ]; then
  npm version "$(jq -r '.[0].version' <<< "$releases")" \
    --no-git-tag-version --allow-same-version --ignore-scripts >/dev/null
  git add package.json
  for lockfile in package-lock.json npm-shrinkwrap.json; do
    if [ -f "$lockfile" ]; then git add "$lockfile"; fi
  done
fi
# "1.4.0", or "contract 1.1.0, client 0.4.0".
summary="$(jq -r 'map(if .name == "" then .version else "\(.name) \(.version)" end) | join(", ")' <<< "$releases")"
git diff --cached --quiet || git commit --quiet -m "chore(release): $summary"

sha="$(git rev-parse HEAD)"
refs=("HEAD:refs/heads/$main" "HEAD:refs/heads/$dev")
released=()
while read -r tag major; do
  git tag -a "$tag" -m "Release $tag"
  refs+=("refs/tags/$tag")
  released+=("$tag")
  if [ -n "$major" ]; then
    git tag --force "$major" "$sha" >/dev/null
    refs+=("+refs/tags/$major")
  fi
done < <(jq -r '.[] | "\(.tag) \(.major)"' <<< "$releases")

if ! git push --quiet --atomic origin "${refs[@]}"; then
  echo "::error::'$main' or '$dev' moved during the release, so nothing was pushed. Remove the 'ship' label from the release PR and add it again."
  exit 1
fi
output "$releases" "$sha"
echo "::notice::Released ${released[*]} ($sha): '$main' and '$dev' fast-forwarded to it."
