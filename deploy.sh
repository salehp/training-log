#!/bin/sh
# Build and publish dist/ to the gh-pages branch.
set -e
cd "$(dirname "$0")"
npm run build
cd dist
rm -rf .git
git init -q
git checkout -qb gh-pages
git add -A
git commit -qm "deploy $(date +%Y-%m-%d-%H%M)"
git push -f https://github.com/salehp/training-log.git gh-pages
rm -rf .git
echo "Deployed: https://salehp.github.io/training-log/"
