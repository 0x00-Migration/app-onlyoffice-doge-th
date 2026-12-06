# Saved changes of the workbook, for the converter test

`workbook.xlsx` was imported into this app and opened in its spreadsheet editor; a number was typed
into cell D1. The editor sent what was typed to the document service as "changes". Saving a document
is the converter opening the editors' binary form of the workbook together with those changes and
writing the file, which `tools/test-x2t.sh` replays on Linux with the converter that ships:

- `changes/changes0.json` — the changes as the editor sends them (base64 text)

The test expects the output to have cell D1 filled and the converter to end with code 0.
