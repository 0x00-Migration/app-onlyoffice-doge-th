#!/usr/bin/env bash
# Generates the font tables ONLYOFFICE's editors and converter read, from the fonts bundled with
# ONLYOFFICE Docs 10.0.0, and the themes of the presentation editor:
#   sdkjs/common/AllFonts.js   the editors' font table
#   fonts/                     the font files the editors download (served at /fonts/)
#   sdkjs/common/Images/       font thumbnails, and the thumbnails of the presentation themes
#   bin/AllFonts.js            the converter's (x2t) font table, needed to export PDF
#   bin/font_selection.bin     the converter's font selection
#   core-fonts/                the same font families, for x2t to read when converting
#   sdkjs/slide/themes/        the presentation themes: their sources, and what allthemesgen makes of them
#
# The generators (allfontsgen, allthemesgen) are Linux x86_64 programs that ship in the package, so
# this runs on Linux x86_64 only (a GitHub Actions runner, for example). The output is committed, so
# nothing has to be generated when the app is built.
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

# The converter (x2t) is started from its own directory, and names the font files by the path they have
# from there, "../../../core-fonts/<family>/<file>", which holds wherever the app is installed. So the
# fonts are put with the converter into a tree laid out as the package is installed and as the app ships
# it, and the generator is started from the converter's directory of that tree:
#   <tree>/core-fonts/<family>/<file>
#   <tree>/server/FileConverter/bin/   the converter and its libraries
#   <tree>/sdkjs, <tree>/web-apps      what the converter's renderer loads
# This matters for font_selection.bin above all: it is a binary cache whose paths cannot be rewritten
# afterwards, and the converter's PDF writer takes the font files from it. A table made from the fonts
# at some other place names them by that place, and every PDF made with it has its lines and tables
# and none of its letters.
WORK="$(mktemp -d)"
SHIP="$WORK/ship"
SHIP_BIN="$SHIP/server/FileConverter/bin"
STAGE="$SHIP/core-fonts"
mkdir -p "$SHIP_BIN" "$STAGE" "$SHIP/server"
cp -R "$DS/server/FileConverter/bin/." "$SHIP_BIN/"
cp -R "$DS/sdkjs" "$SHIP/sdkjs"
cp -R "$DS/web-apps" "$SHIP/web-apps"

# Only the families given go into the tables and into the package.
for family in "$@"; do
  [ -d "$DS/core-fonts/$family" ] || { echo "no such font family: $family" >&2; exit 1; }
  cp -R "$DS/core-fonts/$family" "$STAGE/"
done
cp "$DS/core-fonts/ASC.ttf" "$STAGE/"

# allfontsgen loads libicuuc, libgraphics and libkernel from the converter's directory.
export LD_LIBRARY_PATH="$SHIP_BIN${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
cd "$SHIP_BIN"
FONTS_FROM_HERE="../../../core-fonts"

# It writes into existing folders: the thumbnails start from the package's own image folder.
mkdir -p "$OUT/bin" "$OUT/fonts" "$OUT/sdkjs/common/Images"
cp -R "$DS/sdkjs/common/Images/." "$OUT/sdkjs/common/Images/"

generate() {
  "$GEN" \
    --input="$FONTS_FROM_HERE" \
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

# Both tables must name the fonts by the path from the converter's directory. Were the generator to
# write down where the fonts are on this machine instead, the tables would be worthless elsewhere.
for table in "$OUT/bin/AllFonts.js" "$OUT/bin/font_selection.bin"; do
  if strings "$table" | grep -q "$WORK"; then
    echo "$(basename "$table") names fonts by where they are on this machine:" >&2
    strings "$table" | grep -m2 "$WORK" >&2
    exit 1
  fi
done
echo "first font in the converter's tables: $(strings "$OUT/bin/font_selection.bin" | grep -m1 'ASC.ttf')"
cp "$OUT/bin/AllFonts.js" "$OUT/bin/font_selection.bin" "$SHIP_BIN/"

rm -rf "$OUT/core-fonts"
cp -R "$STAGE" "$OUT/core-fonts"

# What tools/vendor-onlyoffice.sh expects the converter's font table to start with (it makes sure of it).
printf '%s\n' "$FONTS_FROM_HERE" > "$OUT/bin/font-paths.txt"

# ---- presentation themes ----
# The package's themes for presentations are sources only (sdkjs/slide/themes/src/*.pptx). Its install
# script turns them into what the presentation editor shows — each theme's script
# (themes/<theme>/themes.js) and its thumbnails (sdkjs/common/Images/themes) — with allthemesgen, which
# drives the converter. The same three runs are made here, into the output of this script, with the
# converter of the tree above: the package's own converter has font tables naming the fonts by where
# they were when the package was built, and cannot open a theme with them.
ALLTHEMESGEN="$DS/server/tools/allthemesgen"
[ -x "$ALLTHEMESGEN" ] || { echo "missing $ALLTHEMESGEN" >&2; exit 1; }
THEMES="$OUT/sdkjs/slide/themes"
mkdir -p "$THEMES"
cp -R "$DS/sdkjs/slide/themes/." "$THEMES/"
"$ALLTHEMESGEN" --converter-dir="$SHIP_BIN" --src="$THEMES" --output="$OUT/sdkjs/common/Images"
"$ALLTHEMESGEN" --converter-dir="$SHIP_BIN" --src="$THEMES" --output="$OUT/sdkjs/common/Images" --postfix="ios" --params="280,224"
"$ALLTHEMESGEN" --converter-dir="$SHIP_BIN" --src="$THEMES" --output="$OUT/sdkjs/common/Images" --postfix="android" --params="280,224"

echo "== generated =="
du -sh "$OUT/fonts" "$OUT/core-fonts" "$OUT/sdkjs/common/AllFonts.js" "$OUT/sdkjs/common/Images" "$OUT/bin" 2>/dev/null
echo "== presentation themes =="
du -sh "$THEMES" "$OUT/sdkjs/common/Images/themes" 2>/dev/null || true
ls "$THEMES" | awk 'NR<=8 { printf "%s ", $1 } END { print "" }'

