#!/usr/bin/env bash
# Generates the font tables ONLYOFFICE's editors and converter read, from the fonts bundled with
# ONLYOFFICE Docs 10.0.0:
#   sdkjs/common/AllFonts.js   the editors' font table
#   fonts/                     the font files the editors download (served at /fonts/)
#   sdkjs/common/Images/       font thumbnails
#   bin/AllFonts.js            the converter's (x2t) font table, needed to export PDF
#   bin/font_selection.bin     the converter's font selection
#   core-fonts/                the same font families, for x2t to read when converting
#
# The generator (allfontsgen) is a Linux x86_64 program that ships in the package, so this runs on
# Linux x86_64 only (a GitHub Actions runner, for example). Its output is committed, so nothing has to
# be generated when the app is built.
#
# Usage: gen-fonts.sh <unpacked package root> <output directory> <font family directory>...
#        <unpacked package root> is the deb unpacked twice (ar then tar): it contains var/www/onlyoffice.
set -euo pipefail

ROOT="${1:?usage: gen-fonts.sh <unpacked package root> <output directory> <font family directory>...}"
OUT="${2:?usage: gen-fonts.sh <unpacked package root> <output directory> <font family directory>...}"
shift 2
DS="$ROOT/var/www/onlyoffice/documentserver"
BIN="$DS/server/FileConverter/bin"
GEN="$DS/server/tools/allfontsgen"

[ -x "$GEN" ] || { echo "missing $GEN" >&2; exit 1; }
[ $# -gt 0 ] || { echo "no font family directories given" >&2; exit 1; }
mkdir -p "$OUT"

# Only the families given go into the tables and into the package.
STAGE="$(mktemp -d)"
for family in "$@"; do
  [ -d "$DS/core-fonts/$family" ] || { echo "no such font family: $family" >&2; exit 1; }
  cp -R "$DS/core-fonts/$family" "$STAGE/"
done
cp "$DS/core-fonts/ASC.ttf" "$STAGE/"

# allfontsgen loads libicuuc, libgraphics and libkernel from the converter's bin directory.
export LD_LIBRARY_PATH="$BIN${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"

# It writes into existing folders: the thumbnails start from the package's own image folder.
mkdir -p "$OUT/bin" "$OUT/fonts" "$OUT/sdkjs/common/Images"
cp -R "$DS/sdkjs/common/Images/." "$OUT/sdkjs/common/Images/"

generate() {
  "$GEN" \
    --input="$STAGE" \
    --allfonts-web="$OUT/sdkjs/common/AllFonts.js" \
    --allfonts="$OUT/bin/AllFonts.js" \
    --images="$OUT/sdkjs/common/Images" \
    --selection="$OUT/bin/font_selection.bin" \
    --output-web="$OUT/fonts" \
    "$@"
}

# --use-system=false keeps the machine's own system fonts out, so the tables depend on the package
# alone; the vendor's own script uses true, which is tried next if that fails.
if ! generate --use-system="false" --use-system-user-fonts="false"; then
  echo "allfontsgen failed without system fonts; trying the vendor's settings" >&2
  echo "== libraries ==" >&2
  ldd "$GEN" >&2 || true
  generate --use-system="true" --use-system-user-fonts="false"
fi

rm -rf "$OUT/core-fonts"
cp -R "$STAGE" "$OUT/core-fonts"

# The converter's font table lists every font file by the path it had here. tools/vendor-onlyoffice.sh
# rewrites that prefix, so the prefix is written down next to the table.
printf '%s\n' "$STAGE" > "$OUT/bin/font-paths.txt"
rm -rf "$STAGE"

echo "== generated =="
du -sh "$OUT/fonts" "$OUT/core-fonts" "$OUT/sdkjs/common/AllFonts.js" "$OUT/sdkjs/common/Images" "$OUT/bin" 2>/dev/null
