#!/usr/bin/env bash
# Checks one plugin: manifest + hooks (validate), types (tsc), render test (prints the band/pane as ASCII).
# Usage: dev/check.sh <plugin-folder>   e.g. dev/check.sh nemo-flow
set -euo pipefail
p=${1:?plugin folder}
root=$(cd "$(dirname "$0")/.." && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

claude plugin validate "$root/$p" | grep -E '×|√|error|does not parse' || true

dts=$(find / -path '*plugin-authoring/types/claude-code.d.ts' 2>/dev/null | head -1 || true)
if [ -n "$dts" ]; then
  cat > "$work/tsconfig.json" <<JSON
{ "compilerOptions": { "target": "es2023", "lib": ["es2023"], "types": [], "module": "esnext", "moduleResolution": "bundler",
  "strict": true, "noUncheckedIndexedAccess": true, "noEmit": true, "skipLibCheck": true,
  "jsx": "react", "jsxFactory": "h", "jsxFragmentFactory": "Fragment" },
  "include": ["$dts", "$root/$p/hooks", "$root/$p/types"] }
JSON
  (cd "$work" && npx -y -p typescript tsc -p . 2>&1 | grep -v 'npm notice' || true) && echo "tsc done (no lines above = ok)"
else
  echo "tsc skipped: claude-code.d.ts not found (load the plugin-authoring skill once)"
fi

if [ -f "$root/dev/look/$p.test.tsx" ]; then
  cp -r "$root/$p" "$work/plugin"
  mkdir -p "$work/plugin/tests"
  cp "$root/dev/ascii.ts" "$work/plugin/tests/ascii.ts"
  cp "$root/dev/look/$p.test.tsx" "$work/plugin/tests/look.test.tsx"
  (cd "$work/plugin" && claude plugin test .)
fi
