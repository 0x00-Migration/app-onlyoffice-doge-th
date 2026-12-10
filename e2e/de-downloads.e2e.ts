// The document editor's 下载为 tiles must each really save a file. JPG and PNG are made by the engine
// itself (no document service round trip) and used to be proposed under a meaningless name the system
// save dialog refused, so nothing ever arrived; HTML had to survive the same path.
import { readFileSync, statSync } from 'node:fs'
import { expect, test } from 'acdev/test'
import { clickAt, createAndOpen, downloadAs, openList, pause, pressKeys } from './helpers.ts'

test('下载为 saves JPG and PNG images and an HTML page that carry the document', async ({ acde, home }) => {
  const list = await openList(acde)
  const editor = await createAndOpen(acde, list, '#new-docx', '新文档.docx')
  await clickAt(editor, 640, 300)
  await editor.keyboard.insertText('导出为图片和网页 DownloadProbe')
  await pressKeys(editor, 'ctrl+s')
  await pause(1500)

  const checks: [string, number, boolean][] = [
    ['jpg', 5_000, false],
    ['png', 5_000, false],
    ['html', 200, true],
  ]
  for (const [format, minSize, hasText] of checks) {
    const output = `${home}/下载检查.${format}`
    await downloadAs(acde, editor, format, output)
    const size = statSync(output).size
    expect(size, `${format} came out as ${size} bytes`).toBeGreaterThan(minSize)
    if (hasText) expect(readFileSync(output, 'utf8')).toContain('DownloadProbe')
  }
}, { timeout: 300_000 })
