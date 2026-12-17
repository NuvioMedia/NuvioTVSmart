#!/usr/bin/env bash
# Attaches the files of the latest NuvioTVSmart-Installer release to a NuvioTVSmart release and
# removes installer files of older installer versions. Does nothing when they already match.
# Usage: scripts/attach-installer-release.sh <release tag>   (needs GH_TOKEN with contents: write)

set -euo pipefail

tag="${1:?release tag required}"
repo="${GITHUB_REPOSITORY:-NuvioMedia/NuvioTVSmart}"
installer_repo="${INSTALLER_REPO:-NuvioMedia/NuvioTVSmart-Installer}"
prefix="NuvioTVSmart-Installer-"

wanted="$(gh release view --repo "$installer_repo" --json assets --jq ".assets[].name | select(startswith(\"$prefix\"))" | sort)"
if [[ -z "$wanted" ]]; then
    echo "The latest ${installer_repo} release has no installer files." >&2
    exit 1
fi
attached="$(gh release view "$tag" --repo "$repo" --json assets --jq ".assets[].name | select(startswith(\"$prefix\"))" | sort)"
if [[ "$wanted" == "$attached" ]]; then
    echo "${tag} already has the latest installer files."
    exit 0
fi

dir="$(mktemp -d)"
trap 'rm -rf "$dir"' EXIT
gh release download --repo "$installer_repo" --dir "$dir" --pattern "${prefix}*"
gh release upload "$tag" --repo "$repo" --clobber "$dir"/*
while IFS= read -r name; do
    [[ -z "$name" || -e "$dir/$name" ]] || gh release delete-asset "$tag" "$name" --repo "$repo" --yes
done <<< "$attached"
echo "Attached to ${tag}:"
printf '%s\n' "$wanted"
