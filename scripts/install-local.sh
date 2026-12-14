#!/bin/sh
# Build this plugin and install it into Orca from a staging copy: folder installs refuse
# node_modules symlinks, so the repo content is copied without them first.
set -e
cd "$(dirname "$0")/.."
npm run build
STAGE="$HOME/.orca-plugins/$(node -p "require('./package.json').name")-stage"
rm -rf "$STAGE" && mkdir -p "$STAGE"
rsync -a --delete --exclude node_modules --exclude .git --exclude '*.bak*' ./ "$STAGE/"
orca plugin install "$STAGE" "$@"
