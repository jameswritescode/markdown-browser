#!/bin/sh
# Installs the mdb of this folder on Linux in a container, and runs the smoke test there.
# Needs podman or docker. Usage: scripts/linux.sh [markdown file]
set -eu
root=$(cd "$(dirname "$0")/.." && pwd)
out="$root/build/linux"
engine=$(command -v podman || command -v docker)
rm -rf "$out" && mkdir -p "$out"
pnpm --dir "$root" pack --pack-destination "$out" >/dev/null
mv "$out"/*.tgz "$out/package.tgz"
cp "$root/scripts/linux/Dockerfile" "$root/scripts/smoke.mjs" "$root/test/smoke/run.ts" "$out/"
"$engine" build -q -t mdb-linux "$out" >/dev/null
# The file to show goes into the container.
file=${1:-$root/README.md}
mkdir -p "$out/docs" && cp "$file" "$out/docs/"
"$engine" run --rm -v "$out/docs:/home/reader/docs:ro" mdb-linux sh -c \
  'MDB_BIN=$(npm root -g)/@jamesnewton/mdb/bin/mdb.js node --no-warnings scripts/smoke.mjs "docs/$1"' \
  smoke "$(basename "$file")"
