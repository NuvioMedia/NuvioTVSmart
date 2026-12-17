#!/usr/bin/env bash
# Same release metadata as NuvioTV's scripts/release-metadata.sh, read from the "version" in package.json.

set -euo pipefail

version_file="${VERSION_FILE:-package.json}"
target_ref="${1:-HEAD}"

if ! git cat-file -e "${target_ref}^{commit}" 2>/dev/null; then
    echo "Unknown release target: ${target_ref}" >&2
    exit 1
fi

read_version() {
    git show "$1:${version_file}" \
        | sed -nE 's/^  "version"[[:space:]]*:[[:space:]]*"([^"]+)".*$/\1/p' \
        | head -n 1
}

current_version="$(read_version "$target_ref")"
current_bump=""
previous_version=""
previous_bump=""
phase="current"

while IFS= read -r commit; do
    version="$(read_version "$commit")"
    [[ -n "$version" ]] || continue

    if [[ "$phase" == "current" ]]; then
        if [[ "$version" == "$current_version" ]]; then
            current_bump="$commit"
            continue
        fi
        previous_version="$version"
        previous_bump="$commit"
        phase="previous"
        continue
    fi

    if [[ "$version" == "$previous_version" ]]; then
        previous_bump="$commit"
        continue
    fi
    break
done < <(git log "$target_ref" --format='%H' -- "$version_file")

# A release tag marks what actually shipped, so notes start there when it exists.
if [[ -n "$previous_version" ]] && previous_tag="$(git rev-parse --verify --quiet "refs/tags/${previous_version}^{commit}")" \
    && git merge-base --is-ancestor "$previous_tag" "$current_bump"; then
    previous_bump="$previous_tag"
    # A tag on the bump commit of a merged pull request: start after that merge, or the pull
    # request would be listed again through its merge commit.
    merged="$(git rev-list --first-parent --ancestry-path --reverse "${previous_bump}..${current_bump}" | head -n 1)"
    if [[ -n "$merged" ]] && git rev-parse --verify --quiet "${merged}^2" >/dev/null \
        && ! git merge-base --is-ancestor "$previous_bump" "${merged}^1"; then
        previous_bump="$merged"
    fi
fi

if [[ -z "$current_version" ]]; then
    echo "Could not read the version from ${version_file}." >&2
    exit 1
fi

if [[ -z "$current_bump" || -z "$previous_bump" ]]; then
    echo "Could not find two distinct versions in ${version_file}." >&2
    exit 1
fi

if [[ ! "$current_version" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$ ]]; then
    echo "Invalid release version: ${current_version}" >&2
    exit 1
fi

if [[ "$(printf '%s\n%s\n' "$previous_version" "$current_version" | sort -V | tail -n 1)" != "$current_version" ]]; then
    echo "The version must increase from ${previous_version} to ${current_version}." >&2
    exit 1
fi

release_title="$current_version"
version_core="${current_version%%-*}"
version_suffix=""
if [[ "$current_version" == *-* ]]; then
    version_suffix="${current_version#*-}"
fi
if [[ "$version_suffix" == "beta" ]]; then
    release_title="Beta ${version_core}"
elif [[ "$version_suffix" == beta.* ]]; then
    release_title="Beta ${version_core} (${version_suffix#beta.})"
elif [[ "$version_suffix" == "rc" ]]; then
    release_title="Release Candidate ${version_core}"
elif [[ "$version_suffix" == rc.* ]]; then
    release_title="Release Candidate ${version_core} (${version_suffix#rc.})"
fi
release_prerelease="false"
if [[ -n "$version_suffix" ]]; then
    release_prerelease="true"
fi
current_bump_subject="$(git log -1 --format='%s' "$current_bump")"
current_bump_subject_lower="$(printf '%s' "$current_bump_subject" | tr '[:upper:]' '[:lower:]')"
if [[ "$current_bump_subject_lower" == *hotfix* ]]; then
    release_title="${release_title} Hotfix"
fi

printf 'version=%s\n' "$current_version"
printf 'tag=%s\n' "$current_version"
printf 'title=%s\n' "$release_title"
printf 'prerelease=%s\n' "$release_prerelease"
printf 'release_commit=%s\n' "$(git rev-parse "${target_ref}^{commit}")"
printf 'current_bump=%s\n' "$current_bump"
printf 'previous_version=%s\n' "$previous_version"
printf 'previous_bump=%s\n' "$previous_bump"
