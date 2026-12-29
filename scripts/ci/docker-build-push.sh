#!/usr/bin/env bash
source "$(dirname "$0")/lib.sh"

# Build the server image (api + mcp-server, one image; APP_MODE selects the
# runtime) from the repo-root Dockerfile and push it to GHCR.
#
# Tags:
#   sha-<short>            always
#   latest                only on the trunk branch
#   <X.Y.Z>               when building a vX.Y.Z git tag, or when RELEASE_VERSION is set
#
# Env:
#   PUSH=true             actually push (default: build only — safe locally)
#   RELEASE_VERSION=X.Y.Z manual versioned release (from the dispatch input)
#   IMAGE=...             override the image ref (default derives from the
#                         GitHub owner, lower-cased as GHCR requires)
#
# Login is the caller's job (the workflow does `docker login ghcr.io` with the
# built-in GITHUB_TOKEN); this script only builds and pushes.

owner="${GITHUB_REPOSITORY_OWNER:-local}"
owner_lc="$(printf '%s' "$owner" | tr '[:upper:]' '[:lower:]')"
# Named for *this* repository, not the product. It used to be
# `sparql-query-lib`, which is a different repository on the same account (the
# original, still public) — so every push from here was denied with
# `permission_denied: read_package`: GHCR permissions are per package, and a
# repository's GITHUB_TOKEN can only write packages linked to that repository,
# whatever `packages: write` suggests. Nothing had ever published under the old
# name, so renaming cost nothing.
IMAGE="${IMAGE:-ghcr.io/${owner_lc}/sqlib}"
PUSH="${PUSH:-false}"

sha="${GITHUB_SHA:-$(git rev-parse HEAD)}"
short_sha="${sha:0:12}"
ref_name="${GITHUB_REF_NAME:-$(git rev-parse --abbrev-ref HEAD)}"

tags=("sha-${short_sha}")
if [ "$ref_name" = "$TRUNK" ]; then
  tags+=("latest")
fi
if [ "${GITHUB_REF_TYPE:-}" = "tag" ] && [[ "$ref_name" =~ ^v[0-9] ]]; then
  tags+=("${ref_name#v}")
fi
if [ -n "${RELEASE_VERSION:-}" ]; then
  tags+=("${RELEASE_VERSION#v}")
fi

build_args=()
for t in "${tags[@]}"; do build_args+=(--tag "${IMAGE}:${t}"); done

if [ "$PUSH" = "true" ]; then
  # Build and push in one buildx step rather than `docker build` then
  # `docker push`. Going via the local image store produced manifests GHCR
  # rejected with "unknown blob" — the push referenced layers the registry
  # never received. buildx uploads layers and manifest together.
  #
  # --provenance=false keeps the result a plain image rather than an index with
  # an attestation manifest attached, which is what most consumers expect and
  # what the previous pushes produced.
  #
  # Requires a buildx builder that can export to a registry; the workflow sets
  # one up with docker/setup-buildx-action.
  log "docker buildx build --push ${IMAGE} (${tags[*]})"
  docker buildx build "${build_args[@]}" --provenance=false --push -f Dockerfile .
else
  # --network=host: RUN steps share the host network namespace instead of each
  # getting a bridge endpoint. A GitHub-hosted runner does not need this. It is
  # for local runs of this script, and the Justfile's recipes do the same: on one
  # development computer, creating a bridge endpoint fails:
  #
  #   failed to create endpoint ... on network bridge: Unable to enable DIRECT
  #   ACCESS FILTERING - DROP rule: ERROR: ld.so: object
  #   '/usr/local/lib/AppProtection/libAppProtection.so' from /etc/ld.so.preload
  #   cannot be preloaded (cannot open shared object file): ignored.
  #
  # dockerd shells out to iptables to program that rule; `/etc/ld.so.preload`
  # names a library that is not installed, so ld.so writes to stderr on every
  # exec, and dockerd reads the non-empty stderr as the failure. The build needs
  # a network for `pnpm install` either way.
  #
  # This is a workaround, not the fix: the stale `/etc/ld.so.preload` entry
  # breaks `docker run` on that computer too, and removing it is the durable answer.
  # Deliberately not applied to the buildx/push branch above — the
  # docker-container driver rejects --network=host unless the builder was
  # created with `--allow network.host`, so adding it blindly would break
  # publishing to fix building.
  log "docker build ${IMAGE} (${tags[*]})"
  docker build --network=host "${build_args[@]}" -f Dockerfile .
  warn "PUSH!=true — built only, not pushed"
fi
