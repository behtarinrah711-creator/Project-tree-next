#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
deps=$(mktemp -d)
trap 'rm -rf "$deps"' EXIT
npm install --prefix "$deps" --ignore-scripts --no-save --no-audit --no-fund \
  esbuild@0.25.9 react@18.3.1 react-dom@18.3.1 @xyflow/react@12.8.5
NODE_PATH="$deps/node_modules" "$deps/node_modules/.bin/esbuild" scripts/react-gantt/editor.jsx \
  --bundle --format=esm --minify --target=es2020 --legal-comments=inline \
  --outfile=src/modules/wbs/reactGanttBundle.js
