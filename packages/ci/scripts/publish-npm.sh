#!/usr/bin/env bash
#
# publish-npm.sh — publishes the packages of a release to npm, one after the
# other in the order given. Run by the Deploy workflow (.github/workflows/deploy.yml)
# in the root of a checkout of the release.
#
# Every package is checked before the first one is published, and a version npm
# already has is skipped, so a run that failed half-way can be run again.
#
# --ignore-scripts keeps the dependencies' install scripts out of a job that can
# publish, and skips `prepare` and `prepublishOnly`: PR Checks already ran them
# on this commit. So the packages are built here.
#
# Env, one of:
#   PACKAGES  the release action's `packages` output: [{ name, path, version, tag }]
#   TAG       one release to publish by hand, <package>-vX.Y.Z
set -euo pipefail

PACKAGES_FILE=.github/release-packages.json

fail() {
  echo "::error::$1 Nothing was published."
  exit 1
}

# packages_of TAG — PACKAGES for the one listed package TAG names; [] for none.
packages_of() {
  jq -c --arg tag "$1" '
    map("\(.name)-v" as $prefix
      | select($tag | startswith($prefix))
      | .version = ($tag | ltrimstr($prefix))
      | select(.version | test("^[0-9]+\\.[0-9]+\\.[0-9]+$")))' "$PACKAGES_FILE"
}

on_npm() { npm view "$1" version >/dev/null 2>&1; }

if [ -n "${TAG:-}" ]; then PACKAGES="$(packages_of "$TAG")"; fi
mapfile -t packages < <(jq -r '.[] | "\(.path) \(.version)"' <<< "${PACKAGES:-[]}")
if [ ${#packages[@]} -eq 0 ]; then
  fail "'${TAG:-}' is not <package>-vX.Y.Z for a package of $PACKAGES_FILE."
fi

todo=()
for package in "${packages[@]}"; do
  read -r path version <<< "$package"
  read -r name found < <(jq -r '"\(.name) \(.version)"' "$path/package.json")
  [ "$found" = "$version" ] || fail "$path/package.json is at $found, not $version."
  if on_npm "$name@$version"; then
    echo "::notice::$name@$version is already on npm: skipped."
  else
    todo+=("$path")
  fi
done
if [ ${#todo[@]} -eq 0 ]; then exit 0; fi

npm ci --ignore-scripts --no-audit --no-fund
npm run build
for path in "${todo[@]}"; do
  npm publish --workspace "$path" --provenance --access public --ignore-scripts
done
