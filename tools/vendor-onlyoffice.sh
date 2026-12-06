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
# - The only content modification allowed is the boot-script insertion into the three
#   editor index.html files; it is recorded as a git-apply-able unified patch.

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

echo "== [1/7] copying deb files into vendor/onlyoffice"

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

echo "== [2/7] fonts"
if [ -n "$FONTS" ]; then
  # CI-generated font artifacts are preferred: they contain the rendered
  # fonts/ cache + AllFonts.js/font_selection.bin so no allfontsgen run is
  # needed at deploy time. Everything overlays what was copied above.
  copy_dir "$FONTS/core-fonts" "$VEND"                # replaces subset families with full set
  copy_dir "$FONTS/fonts"      "$VEND"                # rendered font cache served at /fonts
  copy_file "$FONTS/sdkjs/common/AllFonts.js" "$VEND/sdkjs/common/AllFonts.js"
  copy_dir "$FONTS/sdkjs/common/Images" "$VEND/sdkjs/common"  # merge overlay
  copy_file "$FONTS/bin/AllFonts.js"        "$VEND/server/FileConverter/bin/AllFonts.js"
  copy_file "$FONTS/bin/font_selection.bin" "$VEND/server/FileConverter/bin/font_selection.bin"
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

echo "== [3/7] writing VERSION"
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

echo "== [4/7] copying upstream server source into vendor/onlyoffice-server"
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

echo "== [5/7] generating boot-script patch"
# Inject one <script> line into each desktop editor's index.html so the host
# page can boot our integration code. This is the ONLY modification to upstream
# files; it is captured as a unified diff so it can be reviewed and re-applied.
BOOT_LINE='<script type="module" src="/edit/boot.js"></script>'
PATCH="$VPATCH/0001-editor-page-boot-script.patch"
: > "$PATCH"
for e in documenteditor spreadsheeteditor presentationeditor; do
  src="$WWW/web-apps/apps/$e/main/index.html"
  dst="$VEND/web-apps/apps/$e/main/index.html"
  [ -f "$src" ] || { warn "index.html missing for $e, patch incomplete"; continue; }
  if grep -q '</body>' "$src"; then
    # Insert the boot line immediately before the closing body tag.
    awk -v line="$BOOT_LINE" 'index($0, "</body>") > 0 && !done { print line; done=1 } { print }' \
      "$src" > "$dst.tmp"
  else
    # Malformed HTML without a body close tag: append at end of file instead.
    { cat "$src"; [ -z "$(tail -c 1 "$src")" ] || echo; printf '%s\n' "$BOOT_LINE"; } > "$dst.tmp"
  fi
  mv "$dst.tmp" "$dst"
  rel="web-apps/apps/$e/main/index.html"
  rc=0
  diff -u --label "a/$rel" "$src" --label "b/$rel" "$dst" >> "$PATCH" || rc=$?
  [ "$rc" -le 1 ] || { echo "error: diff failed for $rel" >&2; exit 1; }
done

echo "== [6/7] verifying patch applies cleanly"
# Self-check: apply the generated patch to pristine copies. Guards against
# silently shipping a patch that git apply will reject later.
CHECKDIR=$(mktemp -d)
trap 'rm -rf "$CHECKDIR"' EXIT
for e in documenteditor spreadsheeteditor presentationeditor; do
  mkdir -p "$CHECKDIR/web-apps/apps/$e/main"
  cp "$WWW/web-apps/apps/$e/main/index.html" "$CHECKDIR/web-apps/apps/$e/main/index.html"
done
( cd "$CHECKDIR" && git apply --check "$PATCH" ) || {
  echo "error: generated patch does not apply cleanly" >&2
  exit 1
}

echo "== [7/7] size report"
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
