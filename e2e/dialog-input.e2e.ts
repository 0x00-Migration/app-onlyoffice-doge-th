// A real click into a text field of an upstream dialog puts the caret into that field, and what is
// typed lands in it: the 页眉和页脚 footer field of the presentation editor, the address field of the
// document editor's 插入链接. (A single-window test session leaves its window without focus, where a
// click does not reach a field — that is the session, not the editors; these tests run in a desktop
// session, where the window has focus.) The tests go at the fields as a user does — a real click,
// then real typing — and require the text, or the link, in the saved document.
import { readFileSync } from 'node:fs'
import { expect, test } from 'acdev/test'
import { zipFiles } from '../src/backend/ooxml.ts'
import { clickAt, clickElement, createAndOpen, editorReady, openList, pause, pressKeys, savedFile, toolbarIconButton } from './helpers.ts'

const activeTag = `document.activeElement ? document.activeElement.tagName : 'none'`

const enabledDialogInputs = `[...document.querySelectorAll('.asc-window input')].filter((e) => e.getBoundingClientRect().width > 0 && !e.disabled)`

async function fieldAt(editor: any, expression: string): Promise<{ x: number; y: number }> {
  let point: { x: number; y: number } | null = null
  for (let i = 0; i < 20 && !point; i++) {
    point = await editor.evaluate(expression).catch(() => null)
    if (!point) await pause(500)
  }
  expect(point, 'the dialog field is there and enabled').toBeTruthy()
  return point!
}

test('the presentation footer field takes the caret from a real click and the text reaches the saved file', async ({ acde, app, home }) => {
  const list = await openList(acde, app)
  const editor = await createAndOpen(acde, list, '#new-pptx', '新演示文稿.pptx')

  await clickElement(editor, `[...document.querySelectorAll('#toolbar .tabs .ribtab')].find((e) => /插入|Insert/.test(e.textContent))`)
  await pause(400)
  await clickElement(editor, toolbarIconButton('btn-editheader'))
  await pause(1500)
  await clickElement(editor, `[...document.querySelectorAll('.asc-window label.checkbox-indeterminate')].filter((e) => e.getBoundingClientRect().width > 0 && /页脚|Footer/.test(e.textContent))[0]`)
  await pause(700)
  const field = await fieldAt(editor, `(() => { const label = [...document.querySelectorAll('.asc-window label.checkbox-indeterminate')].filter((e) => e.getBoundingClientRect().width > 0 && /页脚|Footer/.test(e.textContent))[0]; if (!label) return null; let row = label.parentElement; for (let i = 0; i < 4 && row; i++) { const f = [...row.querySelectorAll('input[type=text], input:not([type])')].find((f) => !f.disabled); if (f) { const r = f.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } } row = row.parentElement } return null })()`)
  await clickAt(editor, field.x, field.y)
  expect(await editor.evaluate<string>(activeTag), 'the footer field has the focus after the click').toBe('INPUT')
  await editor.keyboard.insertText('机密文件')
  await pause(300)
  expect(await editor.evaluate<string>(`JSON.stringify(${enabledDialogInputs}.map((e) => e.value))`), 'the typed text is in the footer field').toContain('机密文件')
  await clickElement(editor, `[...document.querySelectorAll('.asc-window .footer button')].filter((e) => e.getBoundingClientRect().width > 0).find((b) => /全部应用|apply to all/i.test(b.textContent))`)
  await pause(800)
  await pressKeys(editor, 'ctrl+s')
  const id = await editor.evaluate<string>("new URLSearchParams(location.search).get('doc')")
  const pptxPath = savedFile(home, id, 'pptx')
  await expect
    .poll(() => {
      try {
        const files = zipFiles(new Uint8Array(readFileSync(pptxPath)))!
        return [...files.keys()].some((name) => /^ppt\//.test(name) && files.get(name)!.toString('utf8').includes('机密文件'))
      } catch {
        return false
      }
    }, { timeout: 60_000 })
    .toBe(true)
}, { timeout: 300_000 })

test('the document hyperlink address field takes the caret from a real click and the link reaches the saved file', async ({ acde, app, home }) => {
  const list = await openList(acde, app)
  const editor = await createAndOpen(acde, list, '#new-docx', '新文档.docx')
  await clickAt(editor, 640, 300)
  await editor.keyboard.insertText('链接目标 LinkTarget')
  await pause(400)
  await pressKeys(editor, 'ctrl+a')
  await pause(300)

  await clickElement(editor, `[...document.querySelectorAll('#toolbar .tabs .ribtab')].find((e) => /插入|Insert/.test(e.textContent))`)
  await pause(400)
  await clickElement(editor, `(() => { const icon = [...document.querySelectorAll('#toolbar i.btn-big-inserthyperlink')].find((e) => e.getBoundingClientRect().width > 0); return icon ? icon.closest('button') : null })()`)
  await pause(1500)
  const field = await fieldAt(editor, `(() => { const f = document.querySelector('#id-dlg-hyperlink-url input.form-control, #id-dlg-hyperlink-url input'); if (!f || f.disabled) return null; const r = f.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`)
  await clickAt(editor, field.x, field.y)
  expect(await editor.evaluate<string>(activeTag), 'the address field has the focus after the click').toBe('INPUT')
  await editor.keyboard.insertText('https://onlyoffice.com')
  await pause(300)
  expect(await editor.evaluate<string>(`document.querySelector('#id-dlg-hyperlink-url input').value`), 'the address is in the field').toBe('https://onlyoffice.com')
  await clickElement(editor, `[...document.querySelectorAll('.asc-window .footer button')].filter((e) => e.getBoundingClientRect().width > 0).find((b) => /添加|确定|OK/.test(b.textContent))`)
  await pause(1000)
  await pressKeys(editor, 'ctrl+s')
  const id = await editor.evaluate<string>("new URLSearchParams(location.search).get('doc')")
  const docxPath = savedFile(home, id, 'docx')
  await expect
    .poll(() => {
      try {
        const files = zipFiles(new Uint8Array(readFileSync(docxPath)))!
        const rels = [...files.keys()].filter((name) => /document\.xml\.rels$/.test(name))
        const linked = rels.some((name) => files.get(name)!.toString('utf8').includes('https://onlyoffice.com'))
        const display = [...files.keys()].filter((name) => /^word\/document\.xml$/.test(name)).some((name) => files.get(name)!.toString('utf8').includes('w:hyperlink'))
        return linked && display
      } catch {
        return false
      }
    }, { timeout: 60_000 })
    .toBe(true)
}, { timeout: 300_000 })
