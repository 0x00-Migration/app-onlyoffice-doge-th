// The backend: ONLYOFFICE's document service with the shell's routes mounted on it.
import http from 'node:http'
import { setResourceRoot } from './store.ts'
import * as store from './store.ts'
import { startDocService } from './docservice.ts'
import { createShell, markDocumentServiceReady } from './shell-routes.ts'

export const PORT = Number(process.env.PORT) || 3000

export async function start(): Promise<void> {
  setResourceRoot(import.meta.dir)
  const dataDir = process.env.ACDE_APP_DATA || process.cwd()
  await store.ensureDirs()

  const shell = createShell()
  let server: http.Server
  try {
    ;({ server } = await startDocService({ backendRoot: import.meta.dir, dataDir }, (app) => {
      app.use('/api', shell)
    }))
    markDocumentServiceReady()
  } catch (error) {
    // Without the document service the list still works: documents can be created, imported and
    // exported, and the editor window says that editing is unavailable.
    console.error('[backend] the document service did not start', error)
    server = http.createServer((req, res) => {
      if (!req.url?.startsWith('/api/')) {
        res.writeHead(404, { 'content-type': 'application/json; charset=utf-8' })
        return res.end(JSON.stringify({ error: 'document service is not running' }))
      }
      req.url = req.url.slice('/api'.length)
      return shell(req, res)
    })
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(PORT, '127.0.0.1', () => resolve())
    })
  }

  console.log(`[backend] ONLYOFFICE Docs is listening on port ${PORT} (data directory ${dataDir})`)
}
