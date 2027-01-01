#!/usr/bin/env bash
# Copies the rules engine and the map into the Lambda folder (server and client share the same code and data).
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p lambda/game
cp ../app/src/game/engine.js ../app/src/game/config.js ../app/src/game/rng.js lambda/game/
cp ../app/public/data/mappa.json lambda/mappa.json
