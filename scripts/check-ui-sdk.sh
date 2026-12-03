#!/usr/bin/env bash
# Flags hand-rolled ARIA widget roles in web/src that should use @ui-sdk/react/* primitives.
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
pattern='role="(dialog|alertdialog|listbox|menu|menubar|tablist|radiogroup|switch|slider|toolbar|tree)"'

if matches="$(grep -rnE "$pattern" "$root/web/src" 2>/dev/null)"; then
  echo "Hand-rolled ARIA widget roles found (use @ui-sdk/react/* primitives instead):" >&2
  echo "$matches" >&2
  exit 1
fi

echo "OK: no hand-rolled ARIA widget roles in web/src"
