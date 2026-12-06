#!/usr/bin/env bash
# Runs the Linux x2t of the ONLYOFFICE Docs package on the conversions the app relies on, with the
# font tables made by gen-fonts.sh: docx/xlsx/pptx to the editors' binary format and back, and to PDF.
# For a Linux x86_64 machine (a GitHub Actions runner); it proves the converter and the font tables
# work together before they ship.
#
# Usage: test-x2t.sh <unpacked package root> <output directory of gen-fonts.sh>
set -euo pipefail

ROOT="${1:?usage: test-x2t.sh <unpacked package root> <output directory of gen-fonts.sh>}"
GEN="${2:?usage: test-x2t.sh <unpacked package root> <output directory of gen-fonts.sh>}"
DS="$ROOT/var/www/onlyoffice/documentserver"
BIN="$DS/server/FileConverter/bin"

# The converter reads its font table from its own directory.
cp "$GEN/bin/AllFonts.js" "$GEN/bin/font_selection.bin" "$BIN/"

# It is started from a directory of its own, as the app starts it from the app's data directory.
WORK="$(mktemp -d)"
cd "$WORK"
TEMPLATES="$DS/document-templates/new/default"

# try_pdf <description> <directory to start from>
try_pdf() {
  echo "== PDF export: $1"
  local status=0
  (cd "$2" && "$BIN/x2t" ppt2pdf.xml > "$WORK/pdf.log" 2>&1) || status=$?
  echo "exit=$status"
  grep -m3 -i "error\|TypeError" "$WORK/pdf.log" || true
  if [ "$status" -eq 0 ] && [ -s "$WORK/slide.pdf" ]; then
    file "$WORK/slide.pdf"
    return 0
  fi
  rm -f "$WORK/slide.pdf"
  return 1
}

# write_params <name> <file from> <file to> <format number>
write_params() {
  cat > "$1.xml" <<XML
<?xml version="1.0" encoding="utf-8"?>
<TaskQueueDataConvert xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:xsd="http://www.w3.org/2001/XMLSchema"><m_sKey>$1</m_sKey><m_sFileFrom>$2</m_sFileFrom><m_sFileTo>$3</m_sFileTo><m_sTitle></m_sTitle><m_nFormatTo>$4</m_nFormatTo><m_bIsPDFA>false</m_bIsPDFA><m_nCsvTxtEncoding xsi:nil="true" /><m_nCsvDelimiter xsi:nil="true" /><m_nCsvDelimiterChar xsi:nil="true" /><m_bPaid>false</m_bPaid><m_bEmbeddedFonts>false</m_bEmbeddedFonts><m_bFromChanges>false</m_bFromChanges><m_sFontDir>$GEN/core-fonts</m_sFontDir><m_sThemeDir>$DS/sdkjs/slide/themes</m_sThemeDir><m_nLcid>1033</m_nLcid><m_oTimestamp>2026-12-06T12:00:00.000Z</m_oTimestamp><m_bIsNoBase64>true</m_bIsNoBase64><m_sConvertToOrigin>false</m_sConvertToOrigin><m_sJsonParams xsi:nil="true" /></TaskQueueDataConvert>
XML
}

# convert <name> <output file>
convert() {
  echo "== $1"
  local status=0
  "$BIN/x2t" "$1.xml" || status=$?
  echo "exit=$status"
  ls -la "$2"
  [ "$status" -eq 0 ] && [ -s "$2" ]
}

# Editors' binary format: document 0x1001, workbook 0x1002, presentation 0x1003.
# Files: DOCX 0x0041, XLSX 0x0101, PPTX 0x0081, PDF 0x0201.
write_params doc2bin "$TEMPLATES/new.docx" "$WORK/Editor.bin" 4097
convert doc2bin Editor.bin
write_params bin2doc "$WORK/Editor.bin" "$WORK/out.docx" 65
convert bin2doc out.docx
write_params doc2pdf "$TEMPLATES/new.docx" "$WORK/out.pdf" 513
convert doc2pdf out.pdf

write_params xls2bin "$TEMPLATES/new.xlsx" "$WORK/EditorX.bin" 4098
convert xls2bin EditorX.bin
write_params bin2xls "$WORK/EditorX.bin" "$WORK/out.xlsx" 257
convert bin2xls out.xlsx

write_params ppt2bin "$TEMPLATES/new.pptx" "$WORK/EditorP.bin" 4099
convert ppt2bin EditorP.bin
write_params bin2ppt "$WORK/EditorP.bin" "$WORK/out.pptx" 129
convert bin2ppt out.pptx

# Exporting PDF runs the renderer inside x2t, which reads more of its surroundings. It is started
# from several directories to learn which arrangement it needs.
write_params ppt2pdf "$TEMPLATES/new.pptx" "$WORK/slide.pdf" 513
try_pdf "from a scratch directory" "$WORK" || true
try_pdf "from the converter's own directory" "$BIN" || true
cp "$BIN/font_selection.bin" "$BIN/AllFonts.js" "$WORK/"
try_pdf "from a scratch directory holding the font tables too" "$WORK" || true
echo "== direct mode (in out font_selection.bin)"
status=0
"$BIN/x2t" "$TEMPLATES/new.docx" "$WORK/direct.pdf" "$BIN/font_selection.bin" > "$WORK/direct.log" 2>&1 || status=$?
echo "exit=$status"
grep -m3 -i "error\|TypeError" "$WORK/direct.log" || true
ls -la "$WORK/direct.pdf" 2>/dev/null || echo "no direct.pdf"

echo "== outputs"
for file in out.docx out.xlsx out.pptx; do
  unzip -l "$file" | tail -1
done
file out.pdf slide.pdf
