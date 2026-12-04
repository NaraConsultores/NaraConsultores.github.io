// CHG-20261204-ATLAS-PAPELERA-AUTOMATICA-01. Prepara los contextos de Papelera de los expedientes
// que todavía no tienen entrega de Costeo, para que puedan enviarse a la papelera sin un paso manual.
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

const { contract, entry } = JSON.parse(await readFile(resolve(processorDirectory, 'manifest.json'), 'utf8'))
assert.match(contract, /^[a-f0-9]{64}$/)
assert.equal(entry, 'processor.mjs')
const endpoint = functions + 'atlas-startup-refresh?contract=' + contract
const trashEndpoint = functions + 'atlas-startup-refresh-209?' + new URLSearchParams({ contract, scope: 'case-trash' })

const plan = await jsonRead(trashEndpoint)
assert.ok(Number.isInteger(plan?.revision) && Array.isArray(plan.needed) && Array.isArray(plan.canonicalContextIds))
if (!plan.needed.length) {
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
const next = await processor.buildStartupCheckpoint(state, readAsset, {
  includeQueries: true, queryScope: 'case-trash', canonicalContextIds: plan.canonicalContextIds,
})
assert.equal(next.revision, plan.revision)
assert.ok(Array.isArray(next.queries))
const needed = new Set(plan.needed)
const pages = next.queries.filter(page => page.resource === 'costeo-contexto-entrega' && needed.has(page.key))
let installed = 0
for (let offset = 0; offset < pages.length; offset += 100) {
  const batch = pages.slice(offset, offset + 100)
  const response = await request(trashEndpoint, { method: 'POST', body: JSON.stringify({ revision: plan.revision, pages: batch }),
    headers: { ...await authorization(), 'Content-Type': 'application/json' } })
  if (response.status === 409) throw Error('La revisión cambió durante la preparación de Papelera.')
  if (!response.ok) throw Error('Preparación de Papelera HTTP ' + response.status)
  const accepted = await response.json()
  assert.equal(accepted.revision, plan.revision)
  installed += accepted.installed
}
console.log(`Papelera preparada en revisión ${plan.revision}: ${installed} de ${plan.needed.length} expedientes`)
