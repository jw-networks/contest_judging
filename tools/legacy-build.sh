#!/usr/bin/env bash
# Rewrites the app's (and website's) JavaScript in place so older browsers can run it
# (older Samsung Internet / Chrome on older tablets): newer syntax like ?. ?? ||= becomes 2017-era JavaScript.
# The source files stay modern; this runs on the copies being deployed or packaged.
#   tools/legacy-build.sh <folder> [more folders...]
set -euo pipefail
ESBUILD="${ESBUILD:-npx --yes esbuild@0.24.2}"
for dir in "$@"; do
  for f in app.js qr.js sw.js site.js; do
    [ -f "$dir/$f" ] || continue
    $ESBUILD "$dir/$f" --target=es2017 --charset=utf8 --legal-comments=inline --log-level=warning --outfile="$dir/$f" --allow-overwrite
    echo "  made $dir/$f readable by older browsers"
  done
  # Styles too: newer shorthands like inset become ones older browsers know.
  for f in styles.css site.css; do
    [ -f "$dir/$f" ] || continue
    $ESBUILD "$dir/$f" --target=chrome61,safari12 --charset=utf8 --log-level=warning --outfile="$dir/$f" --allow-overwrite
    echo "  made $dir/$f readable by older browsers"
  done
done
