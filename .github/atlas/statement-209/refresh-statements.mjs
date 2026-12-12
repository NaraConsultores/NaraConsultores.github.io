import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { resolve, sep } from 'node:path'
import process from 'node:process'
import { fileURLToPath, pathToFileURL } from 'node:url'

const expectedContract = '6370f43f0104810f0fbaae6861518899aeab15ed547226b21a8a52ca48cfef3f'
const functions = 'https://qopqfmxfnhkrtzakdwbc.supabase.co/functions/v1/'
const site = 'https://demo.naraconsultores.com'
const workerDirectory = fileURLToPath(new URL('.', import.meta.url))
const published = resolve(process.argv[2] || 'demo-app-importaciones-cp')
const inspect = process.argv[3] === '--inspect'
const hash = value => createHash('sha256').update(value).digest('hex')
const manifest = path => readFile(path, 'utf8').then(JSON.parse)
const [candidate, previous, inventory] = await Promise.all([
  manifest(resolve(workerDirectory, 'manifest.json')),
  manifest(resolve(published, 'atlas-checkpoint/manifest.json')),
  manifest(resolve(workerDirectory, 'published-assets.json')),
])
assert.equal(candidate.contract, expectedContract)
assert.equal(candidate.entry, 'processor.mjs')
assert.equal(inventory.candidateContract, candidate.contract)
assert.match(previous.contract, /^[a-f0-9]{64}$/)
// Keep the staging endpoint contract while projecting the same records as the deployed application.
const processorRoot = resolve(published, 'atlas-checkpoint')
assert.equal(previous.entry, 'processor.mjs')
const entry = resolve(processorRoot, previous.entry)
assert.equal(hash(await readFile(entry)), previous.processorSha256)
const publicAssets = new Map(inventory.publicAssets.map(entry => [entry.path, entry]))
const usedAssets = new Set()
const endpoint = functions + 'atlas-startup-refresh?contract=' + previous.contract
const stageEndpoint = functions + 'atlas-startup-refresh-209?contract=' + candidate.contract

async function request(url, options = {}) {
  return fetch(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(70_000) })
}

async function authorization() {
  const url = new URL(process.env.ACTIONS_ID_TOKEN_REQUEST_URL)
  url.searchParams.set('audience', 'atlas-demo-shared-checkpoint')
  const response = await request(url, { headers: { Authorization: 'Bearer ' + process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN } })
  if (!response.ok) throw Error('GitHub OIDC HTTP ' + response.status)
  const token = (await response.json()).value
  assert.equal(typeof token, 'string')
  assert.ok(token.length)
  return { Authorization: 'Bearer ' + token }
}

async function jsonRead(url, headers) {
  const response = await request(url, { headers })
  if (!response.ok) throw Error('Lectura de revisión HTTP ' + response.status)
  return response.json()
}

async function project(state) {
  assert.equal(state.checkpoint?.contract, previous.contract)
  assert.ok(Number.isInteger(state.revision) && state.revision > 0)
  assert.equal(state.checkpoint.revision + state.actions.length, state.revision)
  const processor = await import(pathToFileURL(entry).href)
  assert.equal(processor.checkpointProcessorContract, previous.contract)
  const next = await processor.buildStartupCheckpoint(state, async url => {
    assert.ok(url.startsWith(processor.checkpointAssetBase), 'Recurso fuera del paquete público')
    const key = url.slice(processor.checkpointAssetBase.length)
    const entry = publicAssets.get(key)
    const path = resolve(published, key)
    assert.ok(entry && path.startsWith(published + sep), 'Recurso ajeno al inventario público comprobado')
    const content = await readFile(path)
    assert.equal(content.length, entry.bytes)
    assert.equal(hash(content), entry.sha256)
    usedAssets.add(key)
    return new Response(content)
  }, { includeQueries: true, queryScope: 'statements' })
  assert.equal(next.revision, state.revision)
  assert.equal(next.contract, previous.contract)
  assert.ok(next.queries.length > 0 && next.queries.length <= 50000)
  assert.equal(next.queries.filter(page => page.resource === 'pagos-cuentas' && page.key === '').length, 1)
  assert.ok(next.queries.every(page => page.resource === 'pagos-cuentas' && page.key === '' || page.resource === 'pagos-cuenta' && page.key))
  assert.equal(new Set(next.queries.map(page => page.key)).size, next.queries.length)
  return next.queries
}

function submissionBodies(revision, pages) {
  const maxBody = 8 * 1024 * 1024
  const bodies = []
  let part = [], bytes = 0
  function push(complete) {
    const body = JSON.stringify({ revision, expected: pages.length, pages: part, complete })
    assert.ok(Buffer.byteLength(body) < maxBody)
    bodies.push(body)
    part = []
    bytes = 0
  }
  for (const page of pages) {
    const size = Buffer.byteLength(JSON.stringify(page)) + 1
    assert.ok(size < maxBody - 1024)
    if (part.length >= 100 || bytes + size >= maxBody - 1024) push(false)
    part.push(page)
    bytes += size
  }
  if (part.length) push(false)
  push(true)
  return bodies
}

async function inspectConfirmed() {
  const stateUrl = functions + 'atlas-demo-web/state?' + new URLSearchParams({ checkpoint: previous.contract, reader: 'operativas-3' })
  const state = await jsonRead(stateUrl, { Origin: site, 'X-ATLAS-Workspace': 'shared' })
  assert.equal(state.checkpoint.revision, state.revision, 'Esperar a que arranque consolide los guardados recientes')
  assert.deepEqual(state.actions, [])
  const pages = await project(state)
  console.log(JSON.stringify({ mode: 'inspect', revision: state.revision, pages: pages.length,
    batches: submissionBodies(state.revision, pages).length - 1, readPublishedAssets: [...usedAssets].sort() }))
}

async function installConfirmed() {
  assert.ok(['workflow_dispatch', 'schedule'].includes(process.env.GITHUB_EVENT_NAME))
  assert.equal(process.env.GITHUB_REF, 'refs/heads/main')
  assert.equal(process.env.GITHUB_REPOSITORY?.toLowerCase(), 'naraconsultores/naraconsultores.github.io')
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('ACTIONS_ID_TOKEN_')))
  execFileSync('npm', ['ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: processorRoot, env, stdio: 'ignore' })
  for (let attempt = 0; attempt < 3; attempt++) {
    const headers = await authorization()
    const [status, projected] = await Promise.all([jsonRead(endpoint, headers), jsonRead(stageEndpoint, headers)])
    if (projected.status === 'ready' && projected.revision === status.revision) return console.log('Estados de cuenta ya disponibles en revisión ' + status.revision)
    if (status.checkpoint !== status.revision || status.target !== status.revision || status.actions !== 0)
      throw Error('El arranque vigente aún debe consolidar guardados recientes.')
    const state = await jsonRead(endpoint + '&checkpoint=' + status.checkpoint + '&target=' + status.target, headers)
    if (state === null) continue
    assert.equal(state.revision, status.revision)
    if (status.checkpoint_hash) assert.equal(hash(state.checkpoint.payload), status.checkpoint_hash)
    const pages = await project(state)
    const bodies = submissionBodies(state.revision, pages)
    let stale = false
    for (const [index, body] of bodies.entries()) {
      const response = await request(stageEndpoint, { method: 'POST', body,
        headers: { ...await authorization(), 'Content-Type': 'application/json' } })
      if (response.status === 409) { stale = true; break }
      if (!response.ok) throw Error('Preparación de Estados de cuenta HTTP ' + response.status)
      const accepted = await response.json()
      assert.equal(accepted.revision, state.revision)
      assert.ok((index === bodies.length - 1 ? ['ready'] : ['staged', 'ready']).includes(accepted.status))
    }
    if (!stale) return console.log('Estados de cuenta disponibles en revisión ' + state.revision + ' (' + pages.length + ' páginas)')
  }
  throw Error('La revisión compartida cambió durante la preparación; vuelve a ejecutar el trabajo manual.')
}

if (inspect) await inspectConfirmed()
else await installConfirmed()
