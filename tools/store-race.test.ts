import { afterAll, expect, test } from 'bun:test'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'store-race-'))
process.env.ACDE_APP_DATA = dataDir
const store = await import('../src/backend/store.ts')
const sessions = await import('../src/backend/sessions.ts')

afterAll(async () => {
  await fs.rm(dataDir, { recursive: true, force: true })
})

function bytes(text: string): Uint8Array {
  return new TextEncoder().encode(text)
}

async function makeDocument(title = 'test.docx') {
  return store.importFile(title, bytes('initial contents'))
}

async function exists(file: string): Promise<boolean> {
  return fs.access(file).then(
    () => true,
    () => false,
  )
}

async function expectStoreError(promise: Promise<unknown>, status: number): Promise<void> {
  let error: unknown
  try {
    await promise
  } catch (caught) {
    error = caught
  }
  expect(error).toMatchObject({ status })
}

async function within<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(`operation did not finish within ${ms} ms`)), ms)
      }),
    ])
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

/** Hold one document's next original-file write without changing the store's production API. */
function pauseNextOriginalWrite(id: string) {
  const directory = path.join(store.DOCS_DIR, id)
  const originalWriteFile = fs.writeFile
  let releaseGate!: () => void
  let markStarted!: () => void
  let paused = false
  const gate = new Promise<void>((resolve) => {
    releaseGate = resolve
  })
  const started = new Promise<void>((resolve) => {
    markStarted = resolve
  })
  fs.writeFile = (async (...args: Parameters<typeof fs.writeFile>) => {
    const file = args[0]
    if (
      !paused &&
      typeof file === 'string' &&
      path.dirname(file) === directory &&
      path.basename(file).startsWith('original.') &&
      file.endsWith('.tmp')
    ) {
      paused = true
      markStarted()
      await gate
    }
    return originalWriteFile(...args)
  }) as typeof fs.writeFile
  return {
    started,
    release: () => releaseGate(),
    restore: () => {
      releaseGate()
      fs.writeFile = originalWriteFile
    },
  }
}

test('concurrent save and rename leave file and metadata consistent', async () => {
  const { id } = await makeDocument('race.docx')
  await Promise.all([store.replaceOriginal(id, bytes('first saved body')), store.rename(id, 'renamed.docx')])

  let meta = await store.stat(id)
  expect(meta.title).toBe('renamed.docx')
  expect(meta.size).toBe('first saved body'.length)
  expect(await fs.readFile(store.originalPath(meta), 'utf8')).toBe('first saved body')

  await Promise.all([store.rename(id, 'renamed-before-save.docx'), store.replaceOriginal(id, bytes('second saved body'))])
  meta = await store.stat(id)
  expect(meta.title).toBe('renamed-before-save.docx')
  expect(meta.size).toBe('second saved body'.length)
  expect(await fs.readFile(store.originalPath(meta), 'utf8')).toBe('second saved body')
})

test('concurrent atomic writes to one target all succeed', async () => {
  const file = path.join(dataDir, 'atomic', 'shared.txt')
  const payloads = Array.from({ length: 32 }, (_, index) => `writer-${index}:${'x'.repeat(index + 1)}`)
  await Promise.all(payloads.map((payload) => store.writeFileAtomic(file, payload)))

  expect(payloads).toContain(await fs.readFile(file, 'utf8'))
  const names = await fs.readdir(path.dirname(file))
  expect(names.filter((name) => name.endsWith('.tmp'))).toEqual([])
})

test('writes requested after deletion fail without recreating the document', async () => {
  const { id } = await makeDocument('delete-race.docx')
  const paused = pauseNextOriginalWrite(id)
  const firstSave = store.replaceOriginal(id, bytes('saved before delete'))
  let deletion: Promise<void> = Promise.resolve()
  let laterWrites: Promise<unknown>[] = []
  try {
    await within(paused.started, 2000)
    deletion = store.remove(id)
    laterWrites = [
      expectStoreError(store.replaceOriginal(id, bytes('must not revive')), 404),
      expectStoreError(store.keepLatestBin(id, bytes('must not revive either')), 404),
      expectStoreError(store.rename(id, 'must-not-revive.docx'), 404),
    ]
    paused.release()
    await Promise.all([firstSave, deletion, ...laterWrites])
    expect(await exists(path.join(store.DOCS_DIR, id))).toBe(false)
  } finally {
    paused.restore()
    await Promise.allSettled([firstSave, deletion, ...laterWrites])
  }
})

test('new and imported documents get distinct titles, even together', async () => {
  const first = await store.create({ kind: 'docx', title: '自动编号.docx' })
  const second = await store.create({ kind: 'docx', title: '自动编号.docx' })
  expect([first.title, second.title]).toEqual(['自动编号.docx', '自动编号 2.docx'])
  const imported = await store.importFile('导入重名.docx', bytes('one'))
  const importedAgain = await store.importFile('导入重名.docx', bytes('two'))
  expect([imported.title, importedAgain.title]).toEqual(['导入重名.docx', '导入重名 2.docx'])
  const together = await Promise.all([
    store.create({ kind: 'docx', title: '同时新建.docx' }),
    store.create({ kind: 'docx', title: '同时新建.docx' }),
  ])
  expect(new Set(together.map((doc) => doc.title)).size).toBe(2)
})

test('an invalid or colliding rename is an error, never a silent different name', async () => {
  const first = await makeDocument('非法重命名.docx')
  await makeDocument('已占用.docx')
  await expectStoreError(store.rename(first.id, '   '), 400)
  await expectStoreError(store.rename(first.id, 'a/b.docx'), 400)
  await expectStoreError(store.rename(first.id, `${'长'.repeat(201)}.docx`), 400)
  await expectStoreError(store.rename(first.id, '已占用.docx'), 409)
  expect((await store.stat(first.id)).title).toBe('非法重命名.docx')
})

test('a blocked document does not block writes to another document', async () => {
  const first = await makeDocument('first.docx')
  const second = await makeDocument('second.docx')
  const paused = pauseNextOriginalWrite(first.id)
  const firstSave = store.replaceOriginal(first.id, bytes('blocked first document'))
  let secondWrites: Promise<void> = Promise.resolve()
  try {
    await within(paused.started, 2000)
    secondWrites = (async () => {
      await store.replaceOriginal(second.id, bytes('independent second document'))
      await store.rename(second.id, 'second-renamed.docx')
    })()
    await within(secondWrites, 2000)

    const meta = await store.stat(second.id)
    expect(meta.title).toBe('second-renamed.docx')
    expect(meta.size).toBe('independent second document'.length)
    expect(await fs.readFile(store.originalPath(meta), 'utf8')).toBe('independent second document')
  } finally {
    paused.restore()
    await Promise.allSettled([firstSave, secondWrites])
  }
})

test('an editor save request is retried until answered and duplicate answers are harmless', async () => {
  const { id } = await makeDocument('save-request.docx')
  const { holder } = await sessions.keyToOpen(id)
  const request = sessions.requestEditorSave(id)!
  expect(sessions.pollEditorSave(id, holder)).toEqual({ request: request.id })
  // A lost GET response does not consume the request: the next poll returns the same one.
  expect(sessions.pollEditorSave(id, holder)).toEqual({ request: request.id })
  expect(sessions.answerEditorSave(id, holder, request.id, '')).toBe(true)
  expect(sessions.answerEditorSave(id, holder, request.id, '')).toBe(true)
  await request.done
  expect(sessions.pollEditorSave(id, holder)).toEqual({ request: null })
  sessions.finishEditorSave(id, request)

  const next = sessions.requestEditorSave(id)!
  expect(next.id).not.toBe(request.id)
  sessions.answerEditorSave(id, holder, next.id, '')
  sessions.finishEditorSave(id, next)
  sessions.releaseDocument(id, holder)
  sessions.sessionEnded(id, true)
})

test('save reports are matched by session key and generation, not by a global counter', async () => {
  const { id } = await makeDocument('save-generation.docx')
  const time = Date.parse('2026-12-07T08:00:00.000Z')
  sessions.noteSavedReport(id, { key: 'session-a', lastsave: new Date(time).toISOString() })
  expect(sessions.saveReportSequence(id)).toBe(1)
  expect(sessions.hasSaveReport(id, 'session-a', time)).toBe(true)
  expect(sessions.hasSaveReport(id, 'session-a', time + 1)).toBe(false)
  expect(sessions.hasSaveReport(id, 'session-b', time)).toBe(false)
})

test('a closing session settles cleanly or reports its failed final save', async () => {
  const first = await makeDocument('ending-clean.docx')
  const opened = await sessions.keyToOpen(first.id)
  sessions.releaseDocument(first.id, opened.holder)
  const clean = sessions.endingDocument(first.id)!
  sessions.sessionEnded(first.id, true)
  await expect(clean).resolves.toBe(true)
  expect(sessions.endingDocument(first.id)).toBeNull()

  const second = await makeDocument('ending-failed.docx')
  const other = await sessions.keyToOpen(second.id)
  sessions.releaseDocument(second.id, other.holder)
  const failed = sessions.endingDocument(second.id)!
  sessions.sessionEnded(second.id, false)
  await expect(failed).resolves.toBe(false)
  // The failure is a message code; the words follow the language of the page that is told (messages.ts).
  expect(sessions.sessionFailure(second.id)).toBe('session-failure')
  await expect(sessions.keyToOpen(second.id)).rejects.toThrow('没有成功保存')

  // A late clean final report is the automatic recovery path; it does not leave the document blocked.
  sessions.sessionEnded(second.id, true)
  expect(sessions.sessionFailure(second.id)).toBeNull()
  const recovered = await sessions.keyToOpen(second.id)
  sessions.releaseDocument(second.id, recovered.holder, true)
  sessions.sessionEnded(second.id, true)
})

// A session whose editor never loaded the document has nothing to save: its end on the timeout is not a
// failed save, and it must not block reopening with a 503.
test('a session in which no editor loaded the document ends clean on timeout', async () => {
  const doc = await makeDocument('ending-never-loaded.docx')
  const opened = await sessions.keyToOpen(doc.id)
  sessions.releaseDocument(doc.id, opened.holder)
  await expect(sessions.endingDocument(doc.id)!).resolves.toBe(true)
  expect(sessions.sessionFailure(doc.id)).toBeNull()
  const reopened = await sessions.keyToOpen(doc.id)
  sessions.releaseDocument(doc.id, reopened.holder, true)
  sessions.sessionEnded(doc.id, true)
}, { timeout: 30_000 })

test('a blank document is the template of its language, or the one template there is of that language', async () => {
  // The templates are next to the repository's root; the store looks for them next to itself.
  const root = store.resourceDirectory()
  store.setResourceRoot(path.join(import.meta.dir, '..'))
  const templates = path.join(store.resourceDirectory(), 'vendor', 'onlyoffice', 'document-templates', 'new')
  const templateBytes = async (name: string, kind: string) => new Uint8Array(await fs.readFile(path.join(templates, name, `new.${kind}`)))
  const made = async (kind: 'docx' | 'xlsx' | 'pptx', locale: string) => {
    const meta = await store.create({ kind, locale })
    return new Uint8Array(await fs.readFile(path.join(store.DOCS_DIR, meta.id, `original.${kind}`)))
  }
  try {
    // Chinese, however the system says it: with its region, as the language alone, as another region.
    for (const locale of ['zh-CN', 'zh', 'zh-TW']) {
      for (const kind of ['docx', 'xlsx', 'pptx'] as const) {
        expect(Buffer.from(await made(kind, locale)).equals(Buffer.from(await templateBytes('zh-CN', kind))), `${kind} for ${locale}`).toBe(true)
      }
    }
    // A language without a template of its own gets the default one, as does one that is not said.
    for (const locale of ['en', 'en-GB', 'fr', undefined]) {
      expect(Buffer.from(await made('docx', locale as string)).equals(Buffer.from(await templateBytes('default', 'docx'))), `docx for ${locale}`).toBe(true)
    }
  } finally {
    store.setResourceRoot(root)
  }
})
