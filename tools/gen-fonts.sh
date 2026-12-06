#!/usr/bin/env bash
# Generates the font tables ONLYOFFICE's editors and converter read, from the fonts bundled with
# ONLYOFFICE Docs 10.0.0, and the themes of the presentation editor:
#   sdkjs/common/AllFonts.js   the editors' font table
#   fonts/                     the font files the editors download (served at /fonts/)
#   sdkjs/common/Images/       font thumbnails, and the thumbnails of the presentation themes
#   bin/AllFonts.js            the converter's (x2t) font table
#   bin/font_selection.bin     the converter's font selection
#   core-fonts/                the same font families, for x2t to read when converting
#   sdkjs/slide/themes/        the presentation themes: their sources, and what allthemesgen makes of them
#
# Both tables of the converter name every font file by the path it has from the converter's directory,
# "../../../core-fonts/<family>/<file>", which holds wherever the app is installed (the converter is
# always started from its own directory). font_selection.bin is a binary cache: its strings are replaced
# in place, by others of the very same length (see below). A table naming fonts by the folder they were
# in on the machine that made it is worthless elsewhere, and quietly so: the converter's PDF writer takes
# the font files from it, and every PDF made with it has its lines and tables and none of its letters.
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

# Where the fonts are, from the converter's directory, in the app.
FONTS_FROM_HERE="../../../core-fonts"

# The generator is given the fonts by an absolute path (a relative one yields empty tables), and writes
# that path into the tables. So the fonts are staged in a folder whose absolute path has exactly as many
# characters as FONTS_FROM_HERE: the binary table can then be rewritten in place, the staged folder's
# path giving way to the relative one without any byte moving.
STAGE="/tmp/f$(date +%s%N | cut -c1-14)"
[ "${#STAGE}" -eq "${#FONTS_FROM_HERE}" ] || { echo "the staging folder's path is not as long as '$FONTS_FROM_HERE': $STAGE" >&2; exit 1; }
mkdir "$STAGE"
trap 'rm -rf "$STAGE" /tmp/f2t-ship*' EXIT

# Only the families given go into the tables and into the package.
for family in "$@"; do
  [ -d "$DS/core-fonts/$family" ] || { echo "no such font family: $family" >&2; exit 1; }
  cp -R "$DS/core-fonts/$family" "$STAGE/"
done
cp "$DS/core-fonts/ASC.ttf" "$STAGE/"

# A tree laid out as the package is installed and as the app ships it, for allthemesgen, which drives
# the converter and reads the fonts through it:
#   <tree>/core-fonts/<family>/<file>
#   <tree>/server/FileConverter/bin/   the converter and its libraries
#   <tree>/sdkjs, <tree>/web-apps      what the converter's renderer loads
WORK="$(mktemp -d /tmp/f2t-ship.XXXXXXXX)"
SHIP="$WORK/ship"
SHIP_BIN="$SHIP/server/FileConverter/bin"
mkdir -p "$SHIP_BIN" "$SHIP/server"
cp -R "$DS/server/FileConverter/bin/." "$SHIP_BIN/"
cp -R "$DS/sdkjs" "$SHIP/sdkjs"
cp -R "$DS/web-apps" "$SHIP/web-apps"
cp -R "$STAGE" "$SHIP/core-fonts"

# allfontsgen loads libicuuc, libgraphics and libkernel from the converter's directory.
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

FONT_COUNT="$(strings "$OUT/bin/font_selection.bin" | grep -c "$STAGE/")" || true
[ "$FONT_COUNT" -gt 0 ] || { echo "the generator found no font in $STAGE" >&2; exit 1; }
# The binary table: each staged path gives way to the relative one, character for character.
STAGE="$STAGE" FONTS_FROM_HERE="$FONTS_FROM_HERE" perl -0777 -pi -e 's/\Q$ENV{STAGE}\E/$ENV{FONTS_FROM_HERE}/g' "$OUT/bin/font_selection.bin"
LEFT="$(strings "$OUT/bin/font_selection.bin" | grep -c "^/")" || true
[ "$LEFT" -eq 0 ] || { echo "the converter's binary table still names fonts by an absolute path:" >&2; strings "$OUT/bin/font_selection.bin" | grep -m3 "^/" >&2; exit 1; }
echo "fonts in the converter's binary table: $FONT_COUNT; first: $(strings "$OUT/bin/font_selection.bin" | grep -m1 'ASC.ttf')"

rm -rf "$OUT/core-fonts"
cp -R "$STAGE" "$OUT/core-fonts"

# The converter's text table (bin/AllFonts.js) still names the fonts by the staged folder's path, which is
# as long as the relative one: tools/vendor-onlyoffice.sh makes the replacement, so the prefix is written
# down next to the table.
printf '%s\n' "$STAGE" > "$OUT/bin/font-paths.txt"

# ---- presentation themes ----
# The package's themes for presentations are sources only (sdkjs/slide/themes/src/*.pptx). Its install
# script turns them into what the presentation editor shows — each theme's script
# (themes/<theme>/themes.js) and its thumbnails (sdkjs/common/Images/themes) — with allthemesgen, which
# drives the converter. The same three runs are made here, into the output of this script, with the
# converter of the tree above, given the tables made here: the package's own converter has tables naming
# the fonts by where they were when the package was built, and cannot open a theme with them.
ALLTHEMESGEN="$DS/server/tools/allthemesgen"
[ -x "$ALLTHEMESGEN" ] || { echo "missing $ALLTHEMESGEN" >&2; exit 1; }
THEMES="$OUT/sdkjs/slide/themes"
mkdir -p "$THEMES"
cp -R "$DS/sdkjs/slide/themes/." "$THEMES/"
cp "$OUT/bin/font_selection.bin" "$SHIP_BIN/"
STAGE="$STAGE" FONTS_FROM_HERE="$FONTS_FROM_HERE" perl -0777 -pe 's/\Q$ENV{STAGE}\E/$ENV{FONTS_FROM_HERE}/g' "$OUT/bin/AllFonts.js" > "$SHIP_BIN/AllFonts.js"
cd "$SHIP_BIN"
"$ALLTHEMESGEN" --converter-dir="$SHIP_BIN" --src="$THEMES" --output="$OUT/sdkjs/common/Images"
"$ALLTHEMESGEN" --converter-dir="$SHIP_BIN" --src="$THEMES" --output="$OUT/sdkjs/common/Images" --postfix="ios" --params="280,224"
"$ALLTHEMESGEN" --converter-dir="$SHIP_BIN" --src="$THEMES" --output="$OUT/sdkjs/common/Images" --postfix="android" --params="280,224"

echo "== generated =="
du -sh "$OUT/fonts" "$OUT/core-fonts" "$OUT/sdkjs/common/AllFonts.js" "$OUT/sdkjs/common/Images" "$OUT/bin" 2>/dev/null
echo "== presentation themes =="
du -sh "$THEMES" "$OUT/sdkjs/common/Images/themes" 2>/dev/null || true
ls "$THEMES" | awk 'NR<=8 { printf "%s ", $1 } END { print "" }'
