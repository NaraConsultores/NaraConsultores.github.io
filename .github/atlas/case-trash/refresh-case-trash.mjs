// CHG-20261204-ATLAS-PAPELERA-AUTOMATICA-01 y CHG-20261204-ATLAS-PAPELERA-VIGENCIA-01.
// Prepara para la Papelera, en la revisión ya consolidada, su configuración y los contextos de los
// expedientes que pueden eliminarse. No toca la configuración ni los contextos canónicos de Costeo.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import process from 'node:process'

const functions = 'https://qopqfmxfnhkrtzakdwbc.supabase.co/functions/v1/'
const root = resolve(process.argv[2] || 'demo-app-importaciones-cp')
const processorDirectory = resolve(root, 'atlas-checkpoint')
const configurationResource = 'costeo-configuracion-entrega'
const contextResource = 'costeo-contexto-entrega'
const maxBatchBytes = 6 * 1024 * 1024

async function request(url, options = {}) {
  return fetch(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(70_000) })
}

async function authorization() {
  const url = new URL(process.env.ACTIONS_ID_TOKEN_REQUEST_URL)
  url.searchParams.set('audience', 'atlas-demo-shared-checkpoint')
  const response = await request(url, { headers: { Authorization: 'Bearer ' + process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN } })
  if (!response.ok) throw Error('GitHub OIDC HTTP ' + response.status)
  const token = (await response.json()).value
  assert.ok(typeof token === 'string' && token.length)
  return { Authorization: 'Bearer ' + token }
}

async function jsonRead(url) {
  const response = await request(url, { headers: await authorization() })
  if (!response.ok) throw Error('Lectura de Papelera HTTP ' + response.status)
  return response.json()
}

function batches(pages) {
  const groups = []
  let current = [], size = 0
  for (const page of pages) {
    const bytes = Buffer.byteLength(JSON.stringify(page)) + 1
    if (bytes > maxBatchBytes) throw Error('Un contexto de Papelera excede el tamaño máximo del lote')
    if (current.length && (current.length >= 100 || size + bytes > maxBatchBytes)) {
      groups.push(current)
      current = []
      size = 0
    }
    current.push(page)
    size += bytes
  }
  if (current.length) groups.push(current)
  return groups
}

const { contract, entry } = JSON.parse(await readFile(resolve(processorDirectory, 'manifest.json'), 'utf8'))
assert.match(contract, /^[a-f0-9]{64}$/)
assert.equal(entry, 'processor.mjs')
const endpoint = functions + 'atlas-startup-refresh?contract=' + contract
const trashEndpoint = functions + 'atlas-startup-refresh-209?' + new URLSearchParams({ contract, scope: 'case-trash' })

const plan = await jsonRead(trashEndpoint)
assert.ok(Number.isInteger(plan?.revision) && typeof plan.stale === 'boolean' && Array.isArray(plan.canonicalContextIds))
if (!plan.stale) {
  console.log('Papelera al día en revisión ' + plan.revision)
  process.exit(0)
}
const status = await jsonRead(endpoint)
if (status.checkpoint !== status.revision || status.target !== status.revision || status.actions !== 0 || status.revision !== plan.revision)
  throw Error(`El arranque vigente aún debe consolidar guardados recientes (${JSON.stringify({ checkpoint: status.checkpoint, target: status.target, revision: status.revision, actions: status.actions, plan: plan.revision })}).`)
const state = await jsonRead(endpoint + '&checkpoint=' + status.checkpoint + '&target=' + status.target)
if (state === null || state.revision !== plan.revision) throw Error('La revisión cambió durante la preparación de Papelera.')

if (!existsSync(resolve(processorDirectory, 'node_modules'))) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('ACTIONS_ID_TOKEN_')))
  execFileSync('npm', ['ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: processorDirectory, env, stdio: 'ignore' })
}
const processor = await import(pathToFileURL(resolve(processorDirectory, entry)).href)
assert.equal(processor.checkpointProcessorContract, contract)
const readAsset = async url => {
  if (!url.startsWith(processor.checkpointAssetBase)) throw Error('Recurso fuera del paquete público de ATLAS')
  const path = resolve(root, url.slice(processor.checkpointAssetBase.length))
  if (!path.startsWith(root + sep)) throw Error('Recurso fuera del paquete público de ATLAS')
  return new Response(await readFile(path))
}

// La configuración sale de las consultas completas; los contextos, de la preparación de Papelera,
// que compacta los expedientes grandes. Las dos se calculan sobre el mismo estado consolidado.
const complete = await processor.buildStartupCheckpoint(structuredClone(state), readAsset, { includeQueries: true })
assert.equal(complete.revision, plan.revision)
const configuration = complete.queries.filter(page => page.resource === configurationResource && page.key === '')
assert.equal(configuration.length, 1, 'Falta la configuración de entrega en la revisión consolidada')
const trash = await processor.buildStartupCheckpoint(state, readAsset, {
  includeQueries: true, queryScope: 'case-trash', canonicalContextIds: plan.canonicalContextIds,
})
assert.equal(trash.revision, plan.revision)
assert.ok(Array.isArray(trash.queries) && trash.queries.every(page => page.resource === contextResource))

let installed = 0
for (const batch of batches([...configuration, ...trash.queries])) {
  const response = await request(trashEndpoint, { method: 'POST', body: JSON.stringify({ revision: plan.revision, pages: batch }),
    headers: { ...await authorization(), 'Content-Type': 'application/json' } })
  if (response.status === 409) throw Error('La revisión cambió durante la preparación de Papelera.')
  if (!response.ok) throw Error('Preparación de Papelera HTTP ' + response.status)
  const accepted = await response.json()
  assert.equal(accepted.revision, plan.revision)
  installed += accepted.installed
}
console.log(`Papelera preparada en revisión ${plan.revision}: configuración y ${trash.queries.length} expedientes (${installed} registros)`)
