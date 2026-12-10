// The document list in English: the page follows the system's language, as the editors do — labels,
// status line, dates, dialogs and the editor it opens are English when the system says English
// (LANG=en_US.UTF-8 acdev test --desktop e2e/desk --workers 1 --timeout 300000 e2e/list-en.e2e.ts).
// Under a Chinese LANG these tests do not apply and are skipped.
import { expect, test } from 'acdev/test'
import { editorReady, openList, pause } from './helpers.ts'

const enTest = /^en/i.test(process.env.LANG || '') ? test : test.skip

// The helpers' createAndOpen says the list's Chinese words, so this file makes its own English way in.
async function createAndOpenEnglish(acde: any, list: any, button: string, title: string) {
  const before = new Set((await acde.windows()).map((window: any) => window.id))
  await list.locator(button).click()
  await expect(list.locator('#status')).toHaveText(`Created ${title}`)
  await list.locator(`#document-rows button[aria-label="Open ${title}"]`).click()
  for (let i = 0; i < 100; i++) {
    const added = (await acde.windows()).find((window: any) => !before.has(window.id))
    if (added) {
      const editor = acde.window({ id: added.id })
      await editorReady(editor)
      return editor
    }
    await pause(250)
  }
  throw new Error('the document did not get a window of its own')
}

enTest('the list page is in English: labels, status line, dates and aria', async ({ acde }) => {
  const list = await openList(acde)
  // The toolbar, the search box and the live region's language.
  await expect(list.locator('#new-docx')).toHaveText('New document')
  await expect(list.locator('#new-xlsx')).toHaveText('New spreadsheet')
  await expect(list.locator('#new-pptx')).toHaveText('New presentation')
  await expect(list.locator('#import')).toHaveText('Import from this computer')
  await expect(list.locator('#search')).toHaveAttribute('placeholder', 'Search documents')
  await expect(list.locator('#new-import')).toHaveAttribute('aria-label', 'New and import')
  await expect(list.locator('#status')).toHaveText('0 documents')
  // The table's own words.
  await expect(list.locator('#documents caption')).toHaveText('Document list')
  await expect(list.locator('#documents th.name')).toHaveText('Name')
  await expect(list.locator('#documents th.kind')).toHaveText('Type')
  await expect(list.locator('#documents th.size')).toHaveText('Size')
  await expect(list.locator('#documents th.time')).toHaveText('Modified')
  await expect(list.locator('#documents th.actions')).toHaveText('Actions')
  // The page says which language it is in, before anything else is painted.
  expect(await list.evaluate('document.documentElement.lang')).toBe('en')

  await list.locator('#new-docx').click()
  await expect(list.locator('#status')).toHaveText('Created New document.docx')
  // The row: an English kind, an English date (e.g. "Dec 10, 2026, 9:12 AM"), English buttons that name
  // their document.
  await expect(list.locator('#document-rows td.kind').first()).toHaveText('Document (docx)')
  await expect
    .poll(() => list.locator('#document-rows td.time').first().textContent(), { timeout: 10_000 })
    .toMatch(/^[A-Z][a-z]{2} \d{1,2}, \d{4}, \d{1,2}:\d{2}\s?(AM|PM)$/)
  await expect(list.locator('button[aria-label="Open New document.docx"]')).toHaveCount(1)
  await expect(list.locator('button[aria-label="Rename New document.docx"]')).toHaveCount(1)
  await expect(list.locator('button[aria-label="Export New document.docx"]')).toHaveCount(1)
  await expect(list.locator('button[aria-label="Delete New document.docx"]')).toHaveCount(1)

  // Searching says its result in English.
  await list.locator('#search').fill('nothing-matches-this')
  await expect(list.locator('#no-results')).toBeVisible()
  await expect(list.locator('#no-results')).toHaveText('No matching documents. Try another word.')
  await expect.poll(() => list.locator('#status').textContent(), { timeout: 10_000 }).toBe('0 of 1 documents shown')
  await list.locator('#search').fill('')

  // A refused rename says why, in English, in the dialog.
  await list.locator('button[aria-label="Rename New document.docx"]').click()
  await expect(list.locator('#rename-dialog')).toBeVisible()
  await expect(list.locator('#rename-title')).toHaveText('Rename document')
  await list.locator('#rename-input').fill('a/b.docx')
  await list.locator('#rename-input').press('enter')
  await expect(list.locator('#rename-error')).toContainText('Rename failed')
  await expect(list.locator('#rename-error')).toContainText('cannot contain')
  await list.locator('#rename-cancel').click()

  // The deletion dialog, in English.
  await list.locator('button[aria-label="Delete New document.docx"]').click()
  await expect(list.locator('#delete-title')).toHaveText('Delete document')
  await expect(list.locator('#delete-text')).toHaveText('Delete “New document.docx”? This cannot be undone.')
  await expect(list.locator('#delete-cancel')).toHaveText('Keep')
  await expect(list.locator('#delete-confirm')).toHaveText('Delete')
  await list.locator('#delete-cancel').click()
}, { timeout: 300_000 })

enTest('the editor it opens is the English editor', async ({ acde }) => {
  const list = await openList(acde)
  const editor = await createAndOpenEnglish(acde, list, '#new-docx', 'New document.docx')
  expect(await editor.evaluate('document.title')).toContain('New document.docx')
  // The File tab is the package's own translation of the editor: English where the system is English.
  await expect
    .poll(
      () =>
        editor.evaluate<string>(
          "(() => { const tab = [...document.querySelectorAll('#toolbar .tabs a')].find((a) => a.id === 'file'); return tab ? tab.textContent.trim() : null })()",
        ),
      { timeout: 30_000 },
    )
    .toBe('File')
}, { timeout: 300_000 })
