import { createServer } from 'node:http'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { checkService } from './monitor.mjs'

const sha = 'a'.repeat(40)
let origin
let webRevision = sha
const server = createServer((req, res) => {
  if (req.url === '/') {
    res.setHeader('content-type', 'text/html')
    res.end('<div id="root"></div>')
  } else if (req.url === '/release.json') {
    res.end(JSON.stringify({ service: 'brubar-web', revision: webRevision }))
  } else {
    res.end(JSON.stringify({ ok: true, service: 'brubar-api', database: 'connected', revision: sha }))
  }
})
beforeAll(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  origin = 'http://127.0.0.1:' + server.address().port
})
afterAll(() => server.close())
it('requires the expected revision from both services', async () => {
  await expect(checkService(origin, origin, sha)).resolves.toBeUndefined()
  await expect(checkService(origin, origin, 'b'.repeat(40))).rejects.toThrow('API_REVISION_MISMATCH')
  webRevision = null
  await expect(checkService(origin, origin, sha)).rejects.toThrow('WEB_REVISION_MISMATCH')
})
