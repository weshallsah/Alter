#!/usr/bin/env sh
# Run Hardhat inside a Linux container. Needed on machines where Hardhat's
# native binary cannot run (for example Windows with Application Control).
#   ./contracts/docker.sh compile
#   ./contracts/docker.sh test
set -eu
dir="$(cd "$(dirname "$0")" && pwd)"
case "$(uname -s)" in MINGW*|MSYS*) dir="$(cygpath -m "$dir")" ;; esac
MSYS_NO_PATHCONV=1 docker run --rm \
  -v "$dir:/work" -v alter_contracts_nm:/work/node_modules -w /work node:22-slim \
  sh -c 'npm install --no-audit --no-fund --no-package-lock hardhat@^3.24.0 typescript@^7.0.2 "@types/node@^22" >/dev/null 2>&1 && npx hardhat "$@"' sh "$@"
