#!/usr/bin/env bash
set -euo pipefail

# One-time per machine: installs mkcert CA into the OS trust store and writes
# MKCERT_CAROOT to .env so compose can mount it for cert generation.
# Requires mkcert: brew install mkcert  |  choco install mkcert

command -v mkcert >/dev/null || { echo "mkcert not found"; exit 1; }

mkcert -install
env_file="$(dirname "$0")/../.env"
caroot_line="MKCERT_CAROOT=$(mkcert -CAROOT)"
# .env also holds the developer's own settings, so we replace only our key.
# We rewrite .env in place from memory so it keeps its mode, and stop on a read error before writing.
rest=""
if [ -e "$env_file" ]; then
  rest=$(grep -v '^MKCERT_CAROOT=' "$env_file") || [ $? -eq 1 ]
fi
{ [ -z "$rest" ] || printf '%s\n' "$rest"; echo "$caroot_line"; } > "$env_file"
echo "Done. Run: docker compose --profile testing up -d"
