#!/bin/sh
# What the app carries beside its code, copied into its resources by the "JaiRA's fonts and island pages"
# build phase:
#
# - Fonts/: the cut faces (packages/universal/fonts), which Info.plist's ATSApplicationFontsPath
#   registers for the app at launch, so a text finds its face by family name as it does on a phone.
# - island/: the island pages (packages/client/dist-island: the code view, the editors, a published
#   page), which a web view loads from the bundle (shims/expo-file-system.ts). Built by
#   `npm --workspace @jaira/client run build:island`; an app built without them draws no island.
set -e
packages="$SRCROOT/../.."
resources="$BUILT_PRODUCTS_DIR/$UNLOCALIZED_RESOURCES_FOLDER_PATH"
mkdir -p "$resources/Fonts"
rsync -a --delete --include='*.ttf' --exclude='*' "$packages/universal/fonts/" "$resources/Fonts/"
if [ -f "$packages/client/dist-island/markdown/index.html" ]; then
  rsync -a --delete "$packages/client/dist-island/" "$resources/island/"
else
  echo "warning: the island pages are not built (npm --workspace @jaira/client run build:island): this app draws no island"
fi
