#!/usr/bin/env bash
#
# vendor-onlyoffice.sh — deterministically prune ONLYOFFICE Docs 10.0.0-169
# into this repo's vendor/ directory and generate the boot-script patch.
#
# Usage:
#   vendor-onlyoffice.sh <documentserver www root> <server source root> <vendor output dir> [<fonts artifacts dir>]
#
# Design notes:
# - set -euo pipefail: any failed copy must abort the run, never leave a half-built vendor tree.
# - Re-runnable: the whole output dir is removed and rebuilt from scratch so two runs
#   over identical inputs produce byte-identical results.
# - cp -R is used everywhere: it preserves the executable bit (required for x2t) and
#   exists on both macOS and Linux. Exclusions are done by pruning after copy, which
#   avoids rsync/tar flag differences between platforms.
# - The upstream server source is copied as-is except for a fixed deny-list
#   (node_modules, lockfiles, .git, tests, docs) pruned at any depth.
# - Four content modifications are made, each recorded as a git-apply-able unified patch:
#   five lines in the three editor index.html files (the script that keeps the editor's early
#   messages, the compatibility script, the ordered loading of the editor's own scripts, the
#   compatibility stylesheet and the app's integration script), one
#   line of the document service's sources (where it loads axios from a folder this app does
#   not have), the version the document service reports (a placeholder in the sources), and
#   the cell editor's insertion of a non-BMP character.
# - The editors' icon sprites for high-density screens are longer than an image this runtime's
#   decoder can decode (more than 8192 pixels a side decodes to nothing), so each of them is
#   reduced to the largest size of the same proportions within that (tools/shrink-sprites.ts).
# - Labels of the package's Chinese translation that are wrong or missing are corrected by key
#   (tools/fix-zh-labels.ts); the file keeps the package's serialization, so it differs from the
#   package's in those values and nothing else. The same tool also writes the symbol-table dialog's
#   Simplified Chinese range names (resources/symboltable/zh.json), which the package only ships
#   in Russian and Traditional Chinese.

set -euo pipefail

usage() {
  echo "usage: $0 <documentserver www root> <server source root> <vendor output dir> [<fonts artifacts dir>]" >&2
  exit 2
}

[ $# -ge 3 ] && [ $# -le 4 ] || usage

WWW=$1        # extracted deb: .../var/www/onlyoffice/documentserver
SRC_SERVER=$2 # ONLYOFFICE/server upstream checkout
OUT=$3        # repo vendor/ directory
FONTS=${4:-}  # optional CI fonts artifacts (may not exist yet)

for d in "$WWW" "$SRC_SERVER"; do
  [ -d "$d" ] || { echo "error: input directory not found: $d" >&2; exit 2; }
done
if [ -n "$FONTS" ] && [ ! -d "$FONTS" ]; then
  echo "error: fonts artifacts dir given but not found: $FONTS" >&2
  exit 2
fi

# Normalize to absolute paths so later cd/stat calls are unambiguous.
WWW=$(cd "$WWW" && pwd)
SRC_SERVER=$(cd "$SRC_SERVER" && pwd)
mkdir -p "$OUT"
OUT=$(cd "$OUT" && pwd)

VEND="$OUT/onlyoffice"          # files from the deb, original in-package layout
VSRV="$OUT/onlyoffice-server"   # upstream server source, pruned
VPATCH="$OUT/patches"           # generated patch

WARNINGS=()
warn() { WARNINGS+=("$1"); echo "WARN: $1"; }

# ---- step 0: clean slate -------------------------------------------------
# Remove any previous output first: guarantees idempotence and that files
# dropped from the copy list never linger from an older run.
rm -rf "$OUT"
mkdir -p "$VEND" "$VSRV" "$VPATCH"

# Helper: copy directory $1 into (existing) parent dir $2, keeping perms.
copy_dir() {
  local src=$1 parent=$2
  [ -d "$src" ] || { warn "source dir missing, skipped: $src"; return 0; }
  mkdir -p "$parent"
  cp -R "$src" "$parent/"
}

copy_file() {
  local src=$1 dst=$2
  [ -f "$src" ] || { warn "source file missing, skipped: $src"; return 0; }
  mkdir -p "$(dirname "$dst")"
  cp "$src" "$dst"
}

echo "== [1/9] copying deb files into vendor/onlyoffice"

# License metadata first (small, required for redistribution compliance).
copy_file "$WWW/LICENSE.txt"     "$VEND/LICENSE.txt"
copy_file "$WWW/3rd-Party.txt"   "$VEND/3rd-Party.txt"

# FileConverter binaries: hard runtime deps of x2t (.so + data files).
# docbuilder (macro/document builder CLI) is not needed by our backend.
copy_dir "$WWW/server/FileConverter/bin" "$VEND/server/FileConverter"
rm -rf "$VEND/server/FileConverter/bin/docbuilder"

# sdkjs: the in-browser editing engine, one dir per app type + shared code.
for d in common word cell slide; do
  copy_dir "$WWW/sdkjs/$d" "$VEND/sdkjs"
done

# web-apps: editor UI. api/ = integration JS API, common/ = shared UI code.
copy_dir "$WWW/web-apps/apps/api"   "$VEND/web-apps/apps"
copy_dir "$WWW/web-apps/apps/common" "$VEND/web-apps/apps"

# Per-editor main/ trees (desktop web editors only).
# Removed: main/resources/help (huge per-language screenshots, ~390MB total),
# main/mobile, main/embed, main/ie (alternate UI builds we do not serve).
# Some of these subdirs may not exist in a given build — skip with a note.
for e in documenteditor spreadsheeteditor presentationeditor; do
  main="$WWW/web-apps/apps/$e/main"
  copy_dir "$main" "$VEND/web-apps/apps/$e"
  for sub in "resources/help" "mobile" "embed" "ie"; do
    if [ -e "$main/$sub" ]; then
      rm -rf "$VEND/web-apps/apps/$e/main/$sub"
    else
      warn "$e/main/$sub not present in source package, nothing pruned"
    fi
  done
done

# web-apps/vendor: third-party browser libs shared by all editors.
# monaco is only used by the macro editor — dropped.
copy_dir "$WWW/web-apps/vendor" "$VEND/web-apps"
rm -rf "$VEND/web-apps/vendor/monaco"

# document-formats: format registry consumed by the editors/backend.
copy_dir "$WWW/document-formats" "$VEND"

# document-templates: blank-file templates for "create new document".
# Only the default locale and zh-CN are kept; the other 40+ locales are dead weight.
for loc in default zh-CN; do
  for ext in docx xlsx pptx; do
    copy_file "$WWW/document-templates/new/$loc/new.$ext" \
              "$VEND/document-templates/new/$loc/new.$ext"
  done
done

echo "== [2/9] sprites of the editors"
# On a high-density screen the editors' icons come from sprites longer than this runtime can
# decode (the document editor's toolbar icons at 2x are 96x11136); without this step such a
# screen shows the toolbars without icons.
command -v bun >/dev/null 2>&1 || { echo "error: bun is needed to reduce the sprites" >&2; exit 1; }
bun "$(dirname "$0")/shrink-sprites.ts" "$VEND/web-apps"

echo "== [2b/9] Chinese labels"
# A number of labels of the package's Chinese translation are wrong or were never translated. They are
# corrected by key, from a table of this app's, each row naming the English it translates and what the
# package says — so that the tool stops rather than overwrite a translation the package has changed since
# (and with it the run, through set -e).
bun "$(dirname "$0")/fix-zh-labels.ts" "$VEND/web-apps/apps"

echo "== [3/9] fonts"
if [ -n "$FONTS" ]; then
  # CI-generated font artifacts are preferred: they contain the rendered
  # fonts/ cache + AllFonts.js/font_selection.bin so no allfontsgen run is
  # needed at deploy time. Everything overlays what was copied above.
  copy_dir "$FONTS/core-fonts" "$VEND"                # replaces subset families with full set
  copy_dir "$FONTS/fonts"      "$VEND"                # rendered font cache served at /fonts
  copy_file "$FONTS/sdkjs/common/AllFonts.js" "$VEND/sdkjs/common/AllFonts.js"
  copy_dir "$FONTS/sdkjs/common/Images" "$VEND/sdkjs/common"  # merge overlay
  # The presentation themes, made from their sources by the same run (each theme's script and thumbnails).
  [ -d "$FONTS/sdkjs/slide/themes" ] && copy_dir "$FONTS/sdkjs/slide/themes" "$VEND/sdkjs/slide"
  copy_file "$FONTS/bin/AllFonts.js"        "$VEND/server/FileConverter/bin/AllFonts.js"
  copy_file "$FONTS/bin/font_selection.bin" "$VEND/server/FileConverter/bin/font_selection.bin"
  # The converter's font table lists the fonts by the path they had on the machine that made the table
  # (that path is written next to the table). The paths are made relative to the converter's working
  # directory, which the app sets to the converter's own directory: from there the fonts are three levels up.
  font_prefix="$(cat "$FONTS/bin/font-paths.txt")"
  sed "s|$font_prefix|../../../core-fonts|g" "$VEND/server/FileConverter/bin/AllFonts.js" > "$VEND/server/FileConverter/bin/AllFonts.js.tmp"
  mv "$VEND/server/FileConverter/bin/AllFonts.js.tmp" "$VEND/server/FileConverter/bin/AllFonts.js"
else
  # Fallback: a curated subset of font families from the package itself.
  # This is enough for docx/xlsx/pptx rendering with Latin + CJK coverage;
  # AllFonts.js is NOT generated here (editors need the CI artifacts for that).
  mkdir -p "$VEND/core-fonts"
  for fam in liberation crosextra caladea dejavu opensans openoffice \
             freefont ubuntu-font-family wqy-zenhei droid arphic-ukai; do
    copy_dir "$WWW/core-fonts/$fam" "$VEND/core-fonts"
  done
  copy_file "$WWW/core-fonts/ASC.ttf" "$VEND/core-fonts/ASC.ttf"
  warn "fonts artifacts dir not provided: fonts/, AllFonts.js and font_selection.bin are absent (expected for now)"
fi

echo "== [4/9] node_modules stand-in"
# The document service loads `win-ca/api`, a library that feeds the Windows certificate store into
# Node. Its native part is one the runtime of this app cannot load, and outside Windows it has nothing
# to do, so a stand-in without a native part takes its place. The document service finds it here first:
# it looks for a library in the node_modules folders upwards from its own files, before it reaches the
# application's dependencies.
mkdir -p "$OUT/node_modules/win-ca"
cat > "$OUT/node_modules/win-ca/package.json" <<'EOF'
{
  "name": "win-ca",
  "version": "0.0.0-none",
  "description": "Stand-in for win-ca outside Windows, where the real library has nothing to do and has no native part.",
  "main": "api.js"
}
EOF
cat > "$OUT/node_modules/win-ca/api.js" <<'EOF'
// Stand-in for the `win-ca` library's `api` (`require('win-ca/api')`), made by tools/vendor-onlyoffice.sh.
//
// win-ca feeds the Windows certificate store into Node. Outside Windows there is no such store, so
// there is nothing to add and nothing to enumerate; the real library's native part is, besides, one the
// runtime of this app cannot load. It offers the same calls as the real one, each doing nothing.
'use strict';

function winCaApi() {
  // Called with the library's options (what to add to the HTTPS agents, in which format) or with a
  // format alone: there are no certificates, so either way nothing is added.
}

// The formats the real library's calls take.
winCaApi.TXT = 0
winCaApi.PEM = 1
winCaApi.DER = 2
// Adds certificates to the HTTPS agents: none to add.
winCaApi.inject = winCaApi
// Windows' certificates in a PEM array: none.
winCaApi.fallback = () => []
// Decodes the Windows program that enumerates certificates: there is none.
winCaApi.exportExe = () => null
// Enumerates the certificates of the store; it ends at once, saying there is none.
winCaApi.forEach = (_der, done) => done(new Error('there is no Windows certificate store on this system'))

module.exports = winCaApi
EOF

echo "== [5/9] writing VERSION"
# VERSION records provenance so the vendor tree can be audited/rebuilt later.
cat > "$VEND/VERSION" <<EOF
Product: ONLYOFFICE Docs (documentserver)
Version: 10.0.0-169
Deb sha256: c841776e56f4987d38516f5718d7b87b89263436178a03a4bee29fd748a11c20
Upstream tag: v10.0.0
Submodule commits:
  server:   f037d2c42fab6ef627f323bd8f8f73b4f99b0cd0
  web-apps: 848568f7f3a07177826e197e6c1311746d8d414a
  sdkjs:    6423d2d976abdea90571f3838fa7f55e01c9d89c
  core:     ed63e94de814ff1d4ea28cddfaba6939bc9df9ed
License: AGPL-3.0
EOF

echo "== [6/9] copying upstream server source into vendor/onlyoffice-server"
# Copy upstream as-is, then prune everything that must not be vendored:
# - node_modules / bun.lock / npm-shrinkwrap.json: we resolve deps ourselves
#   from the repo root package.json; vendored lockfiles would shadow it.
# - .git: vendoring a nested git dir breaks the outer repo.
# - tests / docs: reference material, not runtime code.
# Remove the pre-created target first: `cp -R src dst` would otherwise nest
# the source as dst/upstream instead of filling dst directly.
rm -rf "$VSRV"
cp -R "$SRC_SERVER" "$VSRV"
find "$VSRV" -depth \
  \( -name node_modules -o -name bun.lock -o -name npm-shrinkwrap.json \
     -o -name .git -o -name tests -o -name docs \) \
  -exec rm -rf {} +

# Upstream installs the libraries of each of its parts into a node_modules folder of that part, and
# the line changed here is the one place that names such a folder by path. This application installs
# the libraries of the document service once, next to its backend, where the usual lookup from this
# file finds them. Recorded as a patch, like the one in the next step.
UTILS_REL=Common/sources/utils.js
UTILS_ORIG="$SRC_SERVER/$UTILS_REL"
UTILS="$VSRV/$UTILS_REL"
AXIOS_REQUIRE="require('../node_modules/axios/dist/node/axios.cjs')"
grep -qF "$AXIOS_REQUIRE" "$UTILS_ORIG" || { echo "error: $UTILS_REL no longer loads axios with $AXIOS_REQUIRE" >&2; exit 1; }
sed "s|$AXIOS_REQUIRE|require('axios/dist/node/axios.cjs')|" "$UTILS_ORIG" > "$UTILS"
PATCH="$VPATCH/0002-axios-from-the-application-dependencies.patch"
rc=0
diff -u --label "a/$UTILS_REL" "$UTILS_ORIG" --label "b/$UTILS_REL" "$UTILS" > "$PATCH" || rc=$?
[ "$rc" -le 1 ] || { echo "error: diff failed for $UTILS_REL" >&2; exit 1; }

# The version and build number in the document service's sources are placeholders, which the vendor's
# build replaces with those of the release. The editors compare their own version with the one the
# document service reports, and reload the page when they differ, so they are stamped here with the
# version of this package as its editors state it.
VERSION_TEXT="$(sed -n "s/^ *this\.txtVersionNum = '\([0-9][0-9.]*\)';/\1/p" "$WWW/web-apps/apps/common/main/lib/view/About.js" | head -1)"
case "$VERSION_TEXT" in
  *[!0-9.]*|'') echo "error: the editors' version is not in $WWW/web-apps/apps/common/main/lib/view/About.js (txtVersionNum); found '$VERSION_TEXT'" >&2; exit 1 ;;
esac
PRODUCT_VERSION="${VERSION_TEXT%.*}"
BUILD_NUMBER="${VERSION_TEXT##*.}"
DEFINES_REL=Common/sources/commondefines.js
DEFINES_ORIG="$SRC_SERVER/$DEFINES_REL"
DEFINES="$VSRV/$DEFINES_REL"
sed -e "s|^const buildVersion = '[0-9.]*';|const buildVersion = '$PRODUCT_VERSION';|" \
    -e "s|^const buildNumber = [0-9]*;|const buildNumber = $BUILD_NUMBER;|" \
    "$DEFINES_ORIG" > "$DEFINES"
grep -q "^const buildVersion = '$PRODUCT_VERSION';$" "$DEFINES" && grep -q "^const buildNumber = $BUILD_NUMBER;$" "$DEFINES" \
  || { echo "error: $DEFINES_REL does not state the version as expected" >&2; exit 1; }
PATCH="$VPATCH/0003-version-of-the-package.patch"
rc=0
diff -u --label "a/$DEFINES_REL" "$DEFINES_ORIG" --label "b/$DEFINES_REL" "$DEFINES" > "$PATCH" || rc=$?
[ "$rc" -le 1 ] || { echo "error: diff failed for $DEFINES_REL" >&2; exit 1; }

echo "== [7/9] generating boot-script patch"
# Four script lines and one stylesheet go into each desktop editor's index.html, so that the window
# runs the editor as its page with this app's integration script in the same window:
#   - at the start of <head>, one that keeps the messages the editor posts until the integration script
#     has loaded (the editor could announce itself earlier), the app's compatibility script
#     (public/edit/compat.js), which has to be in place before any of the editor's scripts runs, and its
#     compatibility stylesheet (public/edit/compat.css), which has to be in place before the editor's
#     controls are clicked;
#   - right after RequireJS, the script that has the editor's own scripts run in the order they are
#     asked for (public/edit/modules.js): it has to be in place before the first require call;
#   - the integration script itself (public/edit/boot.js), at the end of the page.
# They are captured as a unified diff, so they can be reviewed and re-applied.
BOOT_LINE='<script type="module" src="/edit/boot.js"></script>'
COMPAT_LINE='<script src="/edit/compat.js"></script>'
COMPAT_CSS_LINE='<link rel="stylesheet" href="/edit/compat.css">'
MODULES_LINE='<script src="/edit/modules.js"></script>'
REQUIRE_LINE='vendor/requirejs/require.js"></script>'
KEEP_LINE='<script>window.__onlyofficeEarlyEvents=[];window.__onlyofficeEarlyListener=function(e){e.source===window&&typeof e.data==="string"&&e.data[0]==="{"&&window.__onlyofficeEarlyEvents.push(e.data)};window.addEventListener("message",window.__onlyofficeEarlyListener,false)</script>'
# Shell quoting inside awk programs is avoided by keeping the programs in variables.
ADD_KEEP='{ print } !kept && index($0, "<head>") > 0 { print keep; print compat; print style; kept = 1 }'
ADD_BOOT='index($0, "</body>") > 0 && !done { print boot; done = 1 } { print }'
ADD_MODULES='{ print } !added && index($0, require) > 0 { print modules; added = 1 }'
PATCH="$VPATCH/0001-editor-page-boot-script.patch"
: > "$PATCH"
for e in documenteditor spreadsheeteditor presentationeditor; do
  src="$WWW/web-apps/apps/$e/main/index.html"
  dst="$VEND/web-apps/apps/$e/main/index.html"
  [ -f "$src" ] || { warn "index.html missing for $e, patch incomplete"; continue; }
  grep -q '<head>' "$src" || { echo "error: $src has no <head> tag to add the keeping script to" >&2; exit 1; }
  [ "$(grep -cF "$REQUIRE_LINE" "$src")" = 1 ] || { echo "error: $src does not load RequireJS exactly once, as the ordered-loading script is added after it" >&2; exit 1; }
  if grep -q '</body>' "$src"; then
    awk -v keep="$KEEP_LINE" -v compat="$COMPAT_LINE" -v style="$COMPAT_CSS_LINE" "$ADD_KEEP" "$src" | awk -v boot="$BOOT_LINE" "$ADD_BOOT" \
      | awk -v require="$REQUIRE_LINE" -v modules="$MODULES_LINE" "$ADD_MODULES" > "$dst.tmp"
  else
    # Malformed HTML without a body close tag: the boot line goes at the end of the file instead.
    { awk -v keep="$KEEP_LINE" -v compat="$COMPAT_LINE" -v style="$COMPAT_CSS_LINE" "$ADD_KEEP" "$src"; [ -z "$(tail -c 1 "$src")" ] || echo; printf '%s\n' "$BOOT_LINE"; } \
      | awk -v require="$REQUIRE_LINE" -v modules="$MODULES_LINE" "$ADD_MODULES" > "$dst.tmp"
  fi
  mv "$dst.tmp" "$dst"
  rel="web-apps/apps/$e/main/index.html"
  rc=0
  diff -u --label "a/$rel" "$src" --label "b/$rel" "$dst" >> "$PATCH" || rc=$?
  [ "$rc" -le 1 ] || { echo "error: diff failed for $rel" >&2; exit 1; }
done

# The cell editor's normal-text insertion receives Unicode code points from the input helper, but used
# String.fromCharCode for them. That keeps only the low 16 bits: an emoji such as U+1F600 became U+F600
# in a cell. Use String.fromCodePoint, which is what the same file's composition path already does.
CELL_REL=sdkjs/cell/sdk-all.js
CELL_ORIG="$WWW/$CELL_REL"
CELL="$VEND/$CELL_REL"
CELL_OLD='if(Array.isArray(v))for(var G=0;G<v.length;++G){var W=String.fromCharCode(v[G]);this.Iga(W)}else W=String.fromCharCode(v),this.Iga(W);'
CELL_NEW='if(Array.isArray(v))for(var G=0;G<v.length;++G){var W=String.fromCodePoint(v[G]);this.Iga(W)}else W=String.fromCodePoint(v),this.Iga(W);'
python3 - "$CELL_ORIG" "$CELL" "$CELL_OLD" "$CELL_NEW" <<'PY'
import sys
original, target, old, new = sys.argv[1:]
with open(original, encoding='utf8') as f:
    source = f.read()
if source.count(old) != 1:
    raise SystemExit('error: the cell editor insertion pattern was not found exactly once')
with open(target, 'w', encoding='utf8') as f:
    f.write(source.replace(old, new))
PY
PATCH="$VPATCH/0004-cell-editor-non-bmp-characters.patch"
rc=0
diff -u --label "a/$CELL_REL" "$CELL_ORIG" --label "b/$CELL_REL" "$CELL" > "$PATCH" || rc=$?
[ "$rc" -le 1 ] || { echo "error: diff failed for $CELL_REL" >&2; exit 1; }

echo "== [8/9] verifying patches apply cleanly"
# Self-check: apply the generated patches to pristine copies. Guards against
# silently shipping a patch that git apply will reject later.
CHECKDIR=$(mktemp -d)
trap 'rm -rf "$CHECKDIR"' EXIT
for e in documenteditor spreadsheeteditor presentationeditor; do
  mkdir -p "$CHECKDIR/web-apps/apps/$e/main"
  cp "$WWW/web-apps/apps/$e/main/index.html" "$CHECKDIR/web-apps/apps/$e/main/index.html"
done
mkdir -p "$CHECKDIR/Common/sources"
cp "$SRC_SERVER/Common/sources/utils.js" "$SRC_SERVER/Common/sources/commondefines.js" "$CHECKDIR/Common/sources/"
mkdir -p "$CHECKDIR/sdkjs/cell"
cp "$WWW/sdkjs/cell/sdk-all.js" "$CHECKDIR/sdkjs/cell/sdk-all.js"
( cd "$CHECKDIR" && for p in "$VPATCH"/*.patch; do git apply --check "$p"; done ) || {
  echo "error: a generated patch does not apply cleanly" >&2
  exit 1
}

echo "== [9/9] size report"
echo "-- total:"
du -sh "$OUT"
echo "-- top-level dirs:"
du -sh "$OUT"/* | sort -k2
echo "-- vendor/onlyoffice subdirs:"
du -sh "$VEND"/* | sort -k2

# stat(1) flags differ between macOS and Linux; pick per platform so the
# report stays deterministic on both.
case "$(uname -s)" in
  Darwin) SIZEDUMP=(stat -f '%z %N') ;;
  *)      SIZEDUMP=(stat -c '%s %n') ;;
esac

echo "-- 15 largest files:"
# awk truncates instead of head, so sort never gets SIGPIPE (pipefail-safe).
find "$OUT" -type f -exec "${SIZEDUMP[@]}" {} + | sort -rn | awk 'NR<=15 { printf "%8.1f MB  %s\n", $1/1048576, substr($0, index($0,$2)) }'

echo "-- files larger than 50 MB:"
find "$OUT" -type f -exec "${SIZEDUMP[@]}" {} + | sort -rn | awk -v lim=$((50*1024*1024)) '$1 > lim { printf "%8.1f MB  %s\n", $1/1048576, substr($0, index($0,$2)) }'

# Git blocks blobs >= 100MB; fail loudly rather than pushing a broken repo.
BIG=$(find "$OUT" -type f -exec "${SIZEDUMP[@]}" {} + | awk -v lim=$((100*1024*1024)) '$1 >= lim { print $2 }')
if [ -n "$BIG" ]; then
  echo "error: files at or above the 100MB git limit:" >&2
  echo "$BIG" >&2
  exit 1
fi

echo "== done. warnings: ${#WARNINGS[@]}"
