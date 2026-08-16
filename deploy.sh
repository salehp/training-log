#!/bin/sh
# Build, stamp the service-worker version, and publish dist/ to gh-pages.
set -e
cd "$(dirname "$0")"
npm run build
BUILD=$(date +%Y%m%d%H%M)
sed -i '' "s/__BUILD__/$BUILD/" dist/sw.js
cd dist
rm -rf .git
git init -q
git checkout -qb gh-pages
git add -A
git commit -qm "deploy $BUILD"
git push -f https://github.com/salehp/training-log.git gh-pages
rm -rf .git
echo "Deployed build $BUILD: https://salehp.github.io/training-log/"
