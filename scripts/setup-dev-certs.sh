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
{ grep -v '^MKCERT_CAROOT=' "$env_file" 2>/dev/null || true; echo "$caroot_line"; } > "$env_file.tmp"
cat "$env_file.tmp" > "$env_file"
rm "$env_file.tmp"
echo "Done. Run: docker compose --profile testing up -d"
