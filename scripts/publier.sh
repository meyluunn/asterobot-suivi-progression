#!/usr/bin/env bash
set -euo pipefail

usage() { echo "Usage : $0 [--app X.Y] [--script X.Y.Z] [--essai]" >&2; exit 2; }
cd "$(dirname "$0")/.."
app=
script=
dry=false
while (( $# )); do
    case "$1" in
        --app) (( $# >= 2 )) || usage; app=$2; shift ;;
        --script) (( $# >= 2 )) || usage; script=$2; shift ;;
        --essai) dry=true ;;
        *) usage ;;
    esac
    shift
done
[[ -n "$app" || -n "$script" ]] || usage
read_version() { sed -n "s/^$1=//p" versions.env; }
app_version=${app:-$(read_version SUIVI_VERSION)}
script_version=${script:-$(read_version PROGRESSION_VERSION)}
[[ "$app_version" =~ ^[0-9]+\.[0-9]+(\.[0-9]+)?$ && "$script_version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || usage

app_source="../suivi-source-$app_version"
script_source="../progression-$script_version"
if [[ -n "$app" ]]; then
    [[ -f "$app_source/main.swift" ]] || { echo "Sources introuvables : $app_source" >&2; exit 1; }
fi
if [[ -n "$script" ]]; then
    [[ -f "$script_source/index.js" && -d "$script_source/lib" ]] ||
        { echo "Sources introuvables : $script_source" >&2; exit 1; }
    manifest="$script_source/asterobot.json"
    if [[ ! -f "$manifest" ]]; then
        manifest="$HOME/Library/Application Support/asterobot/appdata/library/packages/progression/$script_version/asterobot.json"
    fi
    [[ -f "$manifest" ]] || { echo "Manifeste de Progression $script_version introuvable." >&2; exit 1; }
fi

tag="v$script_version-suivi-$app_version"
if "$dry"; then
    printf 'Suivi %s · Progression %s · tag %s\n' "$app_version" "$script_version" "$tag"
    exit 0
fi

[[ "$(git branch --show-current)" == main && -z "$(git status --porcelain)" ]] ||
    { echo "La branche main doit être active et le dépôt propre." >&2; exit 1; }
[[ "$(git config --local --get remote.origin.url)" == https://github.com/meyluunn/asterobot-suivi-progression.git ]] ||
    { echo "Le dépôt distant ne correspond pas au dépôt de publication." >&2; exit 1; }
git fetch origin main
git merge --ff-only origin/main

if git show-ref --verify --quiet "refs/tags/$tag"; then
    [[ "$(git rev-parse "$tag^{commit}")" == "$(git rev-parse HEAD)" ]] ||
        { echo "Cette version existe déjà. Donne un nouveau numéro." >&2; exit 1; }
else
    if [[ -n "$app" ]]; then
        rsync -r --delete --include='/*.swift' --exclude='*' "$app_source/" suivi/
        /usr/libexec/PlistBuddy -c "Set :CFBundleShortVersionString $app_version" suivi/Info.plist
    fi
    if [[ -n "$script" ]]; then
        rsync -r --delete --include='*/' --include='*.js' --exclude='*' "$script_source/lib/" progression/lib/
        cp "$script_source/index.js" progression/index.js
        cp "$manifest" progression/asterobot.json
    fi
    printf 'SUIVI_VERSION=%s\nPROGRESSION_VERSION=%s\n' "$app_version" "$script_version" > versions.env
    git add -- suivi progression versions.env
    git diff --cached --check
    git diff --cached --quiet || git commit -m "Publier Suivi $app_version et Progression $script_version"
    git tag "$tag"
fi

git push --atomic origin main "refs/tags/$tag"
printf 'Publication déclenchée pour %s\n' "$tag"
