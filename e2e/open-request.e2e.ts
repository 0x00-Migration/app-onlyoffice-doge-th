// The file-association path: the OS (a double click in the file manager) asks the app to open a file.
// The request arrives as an open-file request at the window of the app that has been open the longest;
// the file is imported first, then shown in a window of its own, and the list keeps count of it.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { expect, test } from 'acdev/test'
import { editorReady, openList, pause } from './helpers.ts'

async function windowWithTitle(acde: any, before: Set<number>, title: string): Promise<any> {
  for (let i = 0; i < 240; i++) {
    const added = (await acde.windows()).find((window: any) => !before.has(window.id))
    if (added) {
      const editor = acde.window({ id: added.id })
      await editorReady(editor)
      const shown = await editor.evaluate<string>('document.title')
      if (shown.includes(title)) return editor
      // A window of another title (a burst still opening): keep looking among the windows.
      const windows = await acde.windows()
      for (const candidate of windows.filter((w: any) => !before.has(w.id))) {
        try {
          const t = await acde.window({ id: candidate.id }).evaluate<string>('document.title')
          if (t.includes(title)) {
            const window = acde.window({ id: candidate.id })
            await editorReady(window)
            return window
          }
        } catch {
          // Between pages.
        }
      }
    }
    await pause(250)
  }
  throw new Error(`no window opened for ${title}`)
}

test('a file the OS asks the app to open is imported and shown, and joins the list', async ({ acde, home }) => {
  const list = await openList(acde)
  const file = `${home}/双击打开.docx`
  await (await import('node:fs/promises')).writeFile(file, readFileSync(path.resolve('tools/fixtures/import/导入验证.docx')))
  const before = new Set((await acde.windows()).map((window: any) => window.id))
  const result = await (acde as any).openWith({ path: file })
  expect(result).toMatchObject({ ok: true })

  const editor = await windowWithTitle(acde, before, '双击打开.docx')
  expect(await editor.evaluate('document.title')).toContain('双击打开.docx')
  // The list knows the document: it was imported into the store, and the count stays true.
  await expect(list.locator('#status')).toHaveText('已在新窗口打开 双击打开.docx', { timeout: 30_000 })
  await expect
    .poll(() => list.evaluate<boolean>(`[...document.querySelectorAll('td.name')].some((cell) => cell.textContent === '双击打开.docx')`), { timeout: 30_000 })
    .toBe(true)
  await expect(list.locator('#status')).toHaveText('共 1 个文档')
  await editor.close()
}, { timeout: 420_000 })

test('several files opened together each get a window of their own', async ({ acde, home }) => {
  const list = await openList(acde)
  const write = (await import('node:fs/promises')).writeFile
  // Two files of a kind the OS hands this app (docx): a plain text file has no association with it,
  // and the file manager would open that one with another program.
  const first = `${home}/一起打开一.docx`
  const second = `${home}/一起打开二.docx`
  await write(first, readFileSync(path.resolve('tools/fixtures/import/导入验证.docx')))
  await write(second, readFileSync(path.resolve('tools/fixtures/import/报告 文件 📊.docx')))
  const before = new Set((await acde.windows()).map((window: any) => window.id))
  await (acde as any).openWith({ path: first })
  await pause(150)
  await (acde as any).openWith({ path: second })

  const one = await windowWithTitle(acde, before, '一起打开一.docx')
  const two = await windowWithTitle(acde, before, '一起打开二.docx')
  expect(await one.evaluate('document.title')).toContain('一起打开一.docx')
  expect(await two.evaluate('document.title')).toContain('一起打开二.docx')
  // Both documents are in the list, as two separate documents of the store.
  await expect
    .poll(
      () =>
        list.evaluate<boolean>(
          `[...document.querySelectorAll('td.name')].some((cell) => cell.textContent === '一起打开一.docx') && [...document.querySelectorAll('td.name')].some((cell) => cell.textContent === '一起打开二.docx')`,
        ),
      { timeout: 30_000 },
    )
    .toBe(true)
  await one.close()
  await two.close()
}, { timeout: 420_000 })
