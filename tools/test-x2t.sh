#!/usr/bin/env bash
# Runs the Linux x2t of the ONLYOFFICE Docs package on the conversions the app relies on, with the
# font tables made by gen-fonts.sh: docx/xlsx/pptx to the editors' binary format and back, and to PDF.
# For a Linux x86_64 machine (a GitHub Actions runner): it proves the converter and the font tables
# work together in the arrangement the app ships them in.
#
# Usage: test-x2t.sh <unpacked package root> <output directory of gen-fonts.sh>
#   X2T_WORK_DIR: where the conversions and the converter's logs are kept (a new temporary folder by default)
set -euo pipefail

ROOT="${1:?usage: test-x2t.sh <unpacked package root> <output directory of gen-fonts.sh>}"
GEN="${2:?usage: test-x2t.sh <unpacked package root> <output directory of gen-fonts.sh>}"
DS="$ROOT/var/www/onlyoffice/documentserver"
# The folder of this script, taken before the converter's directory becomes the working directory.
HERE="$(cd "$(dirname "$0")" && pwd)"

# The arrangement of the app's package: the converter with its libraries, the fonts three levels up, and
# next to them the editors' engine and the libraries of the editors' apps, which the converter's renderer
# loads (its configuration names them relative to the converter directory).
WORK="${X2T_WORK_DIR:-$(mktemp -d)}"
echo "work directory: $WORK"
SHIP="$WORK/ship"
BIN="$SHIP/server/FileConverter/bin"
FONTS="$SHIP/core-fonts"
mkdir -p "$BIN" "$FONTS" "$SHIP/server"
cp -R "$DS/sdkjs" "$SHIP/sdkjs"
cp -R "$DS/web-apps" "$SHIP/web-apps"
cp -R "$DS/server/FileConverter/bin/." "$BIN/"
rm -f "$BIN/docbuilder"
cp -R "$GEN/core-fonts/." "$FONTS/"
cp "$GEN/bin/font_selection.bin" "$BIN/"

# The converter's font table names the fonts by the path they had on the machine that made the table.
# They are made relative to the converter's working directory, which the app sets to this directory.
sed "s|$(cat "$GEN/bin/font-paths.txt")|../../../core-fonts|g" "$GEN/bin/AllFonts.js" > "$BIN/AllFonts.js"
echo "first font in the converter's table: $(grep -m1 -o '"[^"]*ASC.ttf"' "$BIN/AllFonts.js")"
# The converter's binary font table too must name the fonts by the path they have from here: it is a
# cache whose paths cannot be rewritten, and the PDF writer takes the font files from it.
if strings "$BIN/font_selection.bin" | grep -q "^/"; then
  echo "the converter's binary font table names fonts by absolute paths, of the machine that made it:"
  strings "$BIN/font_selection.bin" | grep -m3 "^/"
  exit 1
fi
echo "first font in the converter's binary table: $(strings "$BIN/font_selection.bin" | grep -m1 "ASC.ttf")"

cd "$BIN"
TEMPLATES="$DS/document-templates/new/default"

# write_params <name> <file from> <file to> <format number> [opened with its saved changes: true]
write_params() {
  cat > "$WORK/$1.xml" <<XML
<?xml version="1.0" encoding="utf-8"?>
<TaskQueueDataConvert xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:xsd="http://www.w3.org/2001/XMLSchema"><m_sKey>$1</m_sKey><m_sFileFrom>$2</m_sFileFrom><m_sFileTo>$3</m_sFileTo><m_sTitle></m_sTitle><m_nFormatTo>$4</m_nFormatTo><m_bIsPDFA>false</m_bIsPDFA><m_nCsvTxtEncoding xsi:nil="true" /><m_nCsvDelimiter xsi:nil="true" /><m_nCsvDelimiterChar xsi:nil="true" /><m_bPaid>false</m_bPaid><m_bEmbeddedFonts>false</m_bEmbeddedFonts><m_bFromChanges>${5:-false}</m_bFromChanges><m_sFontDir>$FONTS</m_sFontDir><m_sThemeDir>$DS/sdkjs/slide/themes</m_sThemeDir><m_nLcid>1033</m_nLcid><m_oTimestamp>2026-12-06T12:00:00.000Z</m_oTimestamp><m_bIsNoBase64>true</m_bIsNoBase64><m_sConvertToOrigin>false</m_sConvertToOrigin><m_sJsonParams xsi:nil="true" /></TaskQueueDataConvert>
XML
}

# convert <name> <output file>
# It fails when x2t fails or leaves no output; the log of the conversion is in <name>.log next to it.
convert() {
  echo "== $1"
  local status=0
  "$BIN/x2t" "$WORK/$1.xml" > "$WORK/$1.log" 2>&1 || status=$?
  echo "exit=$status"
  echo "font files the converter could not load: $(grep -c "Can't load fontfile" "$WORK/$1.log" || true)"
  grep -m3 -i "TypeError\|error code\|Can't load fontfile" "$WORK/$1.log" || true
  if [ "$status" -ne 0 ] || [ ! -s "$2" ]; then
    echo "no output from x2t; its log:"
    head -n 40 "$WORK/$1.log" || true
    return 1
  fi
  ls -la "$2"
}


# The editors' binary form of a document is what the document service asks the converter for when a
# document is opened, and what it hands back to save one: document 8193, workbook 8194, presentation 8195.
# Files: DOCX 65, XLSX 257, PPTX 129, PDF 513.
write_params doc2bin "$TEMPLATES/new.docx" "$WORK/Editor.bin" 8193
convert doc2bin "$WORK/Editor.bin"
write_params bin2doc "$WORK/Editor.bin" "$WORK/out.docx" 65
convert bin2doc "$WORK/out.docx"
write_params doc2pdf "$TEMPLATES/new.docx" "$WORK/out.pdf" 513
convert doc2pdf "$WORK/out.pdf"

# A PDF is of no use without its text: the PDF writer loads the font files by the paths of the font
# table, and where it cannot find them it draws nothing (the page has the tables' lines and no letters).
# The document of fixtures/pdf-text has three lines of Latin text in the fonts the package ships and a
# line of Chinese; the PDF made of it is read back with pdftotext, as any PDF reader reads it.
command -v pdftotext >/dev/null 2>&1 || { echo "pdftotext (poppler-utils) is needed to read the PDF back" >&2; exit 2; }
write_params text2pdf "$HERE/fixtures/pdf-text/text.docx" "$WORK/text.pdf" 513
convert text2pdf "$WORK/text.pdf"
PDF_TEXT="$(pdftotext "$WORK/text.pdf" - 2>/dev/null || true)"
for expected in "quick brown fox" "0123456789" "PDF text check 2026"; do
  if printf '%s' "$PDF_TEXT" | grep -q "$expected"; then
    echo "the PDF has the text: $expected"
  else
    echo "the PDF does not have the text: $expected"
    exit 1
  fi
done
if printf '%s' "$PDF_TEXT" | grep -q "中文"; then
  echo "the PDF has the Chinese text"
else
  echo "note: the Chinese text was not read back from the PDF"
fi

write_params xls2bin "$TEMPLATES/new.xlsx" "$WORK/EditorX.bin" 8194
convert xls2bin "$WORK/EditorX.bin"
write_params bin2xls "$WORK/EditorX.bin" "$WORK/out.xlsx" 257
convert bin2xls "$WORK/out.xlsx"

write_params ppt2bin "$TEMPLATES/new.pptx" "$WORK/EditorP.bin" 8195
convert ppt2bin "$WORK/EditorP.bin"
write_params bin2ppt "$WORK/EditorP.bin" "$WORK/out.pptx" 129
convert bin2ppt "$WORK/out.pptx"
write_params ppt2pdf "$TEMPLATES/new.pptx" "$WORK/slide.pdf" 513
convert ppt2pdf "$WORK/slide.pdf"

# Saving a document is the converter opening the editors' binary form of it together with the changes
# the editors sent, and writing the file. fixtures/save-from-changes holds the changes this app's
# spreadsheet editor sent when a number was typed into cell D1 of a workbook, in the folder layout the
# document service makes for the converter. (The font table matters here: with one whose font files
# cannot be found, the converter fails to apply the changes of a workbook.)
FIXTURES="$HERE/fixtures/save-from-changes"

# save_from_changes <name> <changes file, relative to the fixtures folder>
save_from_changes() {
  echo "== save from changes ($1)"
  local work="$WORK/save-$1"
  mkdir -p "$work/source/changes" "$work/result"
  cp "$FIXTURES/workbook.xlsx" "$work/source/workbook.xlsx"
  write_params "$1-to-bin" "$FIXTURES/workbook.xlsx" "$work/source/Editor.bin" 8194
  convert "$1-to-bin" "$work/source/Editor.bin" || return 1
  cp "$FIXTURES/$2" "$work/source/changes/"
  write_params "$1" "$work/source/Editor.bin" "$work/result/output.xlsx" 257 true
  local status=0
  "$BIN/x2t" "$WORK/$1.xml" > "$WORK/$1.log" 2>&1 || status=$?
  echo "exit=$status"
  grep -m3 -i "TypeError\|error code\|Can't load fontfile" "$WORK/$1.log" || true
  if [ "$status" -ne 0 ] || [ ! -s "$work/result/output.xlsx" ]; then
    echo "the changes were not saved; the last lines of x2t's log:"
    tail -n 12 "$WORK/$1.log" || true
    return 1
  fi
  if unzip -p "$work/result/output.xlsx" xl/worksheets/sheet1.xml | grep -q 'r="D1"'; then
    echo "cell D1, typed in the editor, is in the saved file"
  else
    echo "cell D1, typed in the editor, is not in the saved file"
    return 1
  fi
}
save_from_changes text changes/changes0.json

echo "== outputs"
for file in out.docx out.xlsx out.pptx; do
  unzip -l "$WORK/$file" | tail -1
done
file "$WORK/out.pdf" "$WORK/slide.pdf"
