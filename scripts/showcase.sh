#!/bin/sh
# Run from the repository root after npm ci.
set -eu
ARTIFACT=1 VITE_DEV_SWITCH=0 VITE_SHOWCASE=1 node_modules/.bin/vite build
node scripts-artifact.mjs dist-artifact/showcase-body.html
{
  echo '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">'
  cat dist-artifact/showcase-body.html
} >dist-artifact/LiveBoard.html
