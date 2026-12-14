import { createHash, randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import process from 'node:process'

const functions = 'https://qopqfmxfnhkrtzakdwbc.supabase.co/functions/v1/'
const root = resolve(process.argv[2] || 'demo-app-importaciones-cp')
const processor = resolve(process.argv[3] || resolve(root, 'atlas-checkpoint'))
const sha256 = value => createHash('sha256').update(value).digest('hex')

const temporaryConnectionErrors = new Set([
  'EAI_AGAIN', 'ECONNRESET', 'ETIMEDOUT', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT', 'UND_ERR_SOCKET',
])
const temporaryHttpStatuses = new Set([429, 500, 502, 503, 504])
const retryDelays = [1000, 3000]
const maxQueryPart = 8 * 1024 * 1024 - 1024

async function request(label, url, options, timeout = 55_000) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fetch(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(timeout) })
    } catch (error) {
      const reason = error?.cause?.code || error?.name || 'error'
      const retryIdentity = label === 'OIDC de GitHub' && reason === 'EPIPE'
      if (attempt || reason !== 'TimeoutError' && !temporaryConnectionErrors.has(reason) && !retryIdentity)
        throw Error(`${label}: ${reason}`, { cause: error })
      console.log(`ATLAS: se interrumpió ${label}. Reintentando (${reason}).`)
      await new Promise(resolve => setTimeout(resolve, 1000))
    }
  }
}

async function authorization() {
  const url = new URL(process.env.ACTIONS_ID_TOKEN_REQUEST_URL)
  url.searchParams.set('audience', 'atlas-demo-shared-checkpoint')
  const headers = { Authorization: 'Bearer ' + process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN }
  for (let attempt = 0; ; attempt++) {
    const response = await request('OIDC de GitHub', url, { headers }, 15_000)
    if (response.ok) {
      const { value } = await response.json()
      if (typeof value !== 'string' || !value) throw Error('GitHub OIDC returned no token')
      return { Authorization: 'Bearer ' + value }
    }
    if (!temporaryHttpStatuses.has(response.status) || attempt >= retryDelays.length)
      throw Error(`GitHub OIDC HTTP ${response.status}`)
    await response.body?.cancel()
    await new Promise(resolve => setTimeout(resolve, retryDelays[attempt]))
  }
}

async function installBatch(endpoint, body) {
  for (let attempt = 0; ; attempt++) {
    const response = await request('la confirmación del lote', endpoint, {
      method: 'POST', headers: { ...await authorization(), 'Content-Type': 'application/json' }, body,
    })
    if (!temporaryHttpStatuses.has(response.status) || attempt >= retryDelays.length) return response
    console.log(`ATLAS: la confirmación del lote respondió HTTP ${response.status}. Reintentando el mismo lote.`)
    await response.body?.cancel()
    await new Promise(resolve => setTimeout(resolve, retryDelays[attempt]))
  }
}

async function installQueryParts(endpoint, checkpoint, checkpoint_hash, pages) {
  const parts = []
  let pending = [], size = 0
  for (const page of pages) {
    const bytes = Buffer.byteLength(JSON.stringify(page)) + 1
    if (bytes > maxQueryPart) throw Error('A screen query exceeds the maximum part size')
    // Reserve space for the JSONB representation and digest during staging.
    // A single large page retains the original safety ceiling.
    if (pending.length && size + bytes > Math.min(maxQueryPart, 4 * 1024 * 1024)) {
      parts.push(pending)
      pending = []
      size = 0
    }
    pending.push(page)
    size += bytes
  }
  if (pending.length) parts.push(pending)
  if (parts.length === 1) return installBatch(endpoint, JSON.stringify({
    checkpoint, target: checkpoint, checkpoint_hash, queries: pages,
  }))
  if (!parts.length || parts.length > 64) throw Error('Invalid number of screen query parts')
  const batchEndpoint = endpoint + '&query_batch=' + randomUUID()
  for (const [part, records] of parts.entries()) {
    const accepted = await installBatch(batchEndpoint, JSON.stringify({
      checkpoint, checkpoint_hash, part_count: parts.length, part, queries: records,
    }))
    if (!accepted.ok) return accepted
    const { revision } = await accepted.json()
    if (revision !== checkpoint) throw Error('The staged query revision differs from the checkpoint')
  }
  return installBatch(batchEndpoint, JSON.stringify({ checkpoint, checkpoint_hash, part_count: parts.length }))
}

async function refreshBatch({ contract, includeQueries, forceQueries, endpoint, loadProcessor }) {
  const view = await request('la consulta de revisión', endpoint, { headers: await authorization() })
  if (!view.ok) throw Error(`Checkpoint status HTTP ${view.status}`)
  const snapshot = await view.json()
  if (!snapshot.actions && (!includeQueries || (snapshot.screen_queries_ready && !forceQueries))) {
    console.log(`ATLAS: arranque al día en revisión ${snapshot.checkpoint}.`)
    return
  }

  const bounded = snapshot.checkpoint_batch === true
  const remote = bounded
    ? await request('la lectura del estado', `${endpoint}&checkpoint=${snapshot.checkpoint}&target=${snapshot.target}`,
      { headers: await authorization() })
    : await request('la lectura del estado', `${functions}atlas-demo-web/state?checkpoint=${contract}`, {
      headers: { 'X-ATLAS-Workspace': 'shared', Origin: 'https://demo.naraconsultores.com' },
    })
  if (!remote.ok) throw Error(`ATLAS state HTTP ${remote.status}`)
  const state = await remote.json()
  if (bounded && state === null) {
    console.log('ATLAS: otra ejecución avanzó el arranque. Consultando la revisión vigente.')
    return true
  }
  if (state?.checkpoint?.revision !== snapshot.checkpoint || state.checkpoint.contract !== contract ||
      (snapshot.actions && sha256(state.checkpoint.payload) !== snapshot.checkpoint_hash) || (bounded ? state.revision !== snapshot.target : state.revision < snapshot.target) ||
      state.checkpoint.revision + state.actions.length !== state.revision ||
      snapshot.target - snapshot.checkpoint !== snapshot.actions) {
    console.log('ATLAS: cambió el estado de inicio durante la lectura. Se revisará en la siguiente ejecución.')
    return
  }

  const { buildStartupCheckpoint, checkpointAssetBase, checkpointProcessorContract } = await loadProcessor()
  if (checkpointProcessorContract !== contract) throw Error('Checkpoint processor does not match its manifest')
  const readAsset = async url => {
    if (!url.startsWith(checkpointAssetBase)) throw Error('Resource is outside the ATLAS public package')
    const path = resolve(root, url.slice(checkpointAssetBase.length))
    if (!path.startsWith(root + sep)) throw Error('Resource is outside the ATLAS public package')
    return new Response(await readFile(path))
  }
  // The board already certifies the current projections after a screen-aware save.
  // Intermediate revisions cannot replace a newer workspace's projections.
  const refreshQueries = includeQueries && (forceQueries || !snapshot.screen_queries_ready) && snapshot.target === snapshot.revision
  const next = await buildStartupCheckpoint({ ...state, revision: snapshot.target,
    actions: state.actions.slice(0, snapshot.actions) }, readAsset,
    { includeQueries: refreshQueries })
  if (next.revision !== snapshot.target || next.contract !== contract || !next.payload.startsWith('H4sI'))
    throw Error('Checkpoint result does not match the processed revision')
  if (refreshQueries && !Array.isArray(next.queries))
    throw Error('Checkpoint processor did not return screen queries')
  if (snapshot.actions) {
    const accepted = await installBatch(endpoint, JSON.stringify({ ...snapshot, payload: next.payload }))
    if (accepted.status === 409) {
      console.log('ATLAS: el estado de inicio ya cambió. Se conserva la versión vigente.')
      return
    }
    if (!accepted.ok) throw Error(`Checkpoint installation HTTP ${accepted.status}`)
    const { revision } = await accepted.json()
    if (revision !== next.revision) throw Error('Stored checkpoint revision differs from the result')
    console.log(`ATLAS: estado de arranque actualizado de ${snapshot.checkpoint} a ${revision} (${snapshot.actions} guardados).`)
  }

  if (refreshQueries) {
    const checkpointHash = sha256(snapshot.actions ? next.payload : state.checkpoint.payload)
    const accepted = snapshot.screen_query_parts === true
      ? await installQueryParts(endpoint, next.revision, checkpointHash, next.queries)
      : await installBatch(endpoint, JSON.stringify({
        checkpoint: next.revision, target: next.revision,
        checkpoint_hash: checkpointHash,
        ...(!bounded && { payload: snapshot.actions ? next.payload : state.checkpoint.payload }),
        queries: next.queries,
      }))
    if (accepted.status === 409) {
      console.log('ATLAS: se confirmó otro guardado. Las consultas se prepararán para la revisión vigente.')
      return true
    }
    if (!accepted.ok) throw Error(`Screen queries installation HTTP ${accepted.status}`)
    const { revision } = await accepted.json()
    if (revision !== next.revision) throw Error('Stored screen query revision differs from the result')
    console.log(`ATLAS: consultas de pantalla actualizadas en revisión ${revision}.`)
  }

  // A save can arrive between the checkpoint update and the projection of its queries.
  return { hadActions: snapshot.actions > 0, refreshedQueries: refreshQueries }
}

async function main() {
  const deadline = Date.now() + 300_000
  const { contract, entry, screenQueriesVersion, screenQueryMarkers = [] } = JSON.parse(await readFile(resolve(processor, 'manifest.json'), 'utf8'))
  if (!/^[a-f0-9]{64}$/.test(contract) || entry !== 'processor.mjs') throw Error('Invalid checkpoint processor manifest')
  const queryVersion = screenQueriesVersion || (process.env.ATLAS_STARTUP_SCREEN_QUERIES === 'true' ? 1 : 0)
  if (!Number.isInteger(queryVersion) || queryVersion < 0 || queryVersion > 99) throw Error('Invalid screen query manifest')
  if (!Array.isArray(screenQueryMarkers) || screenQueryMarkers.some(marker => !/^[A-Za-z]{1,60}$/.test(marker)))
    throw Error('Invalid screen query markers')
  const includeQueries = queryVersion > 0
  const params = new URLSearchParams({ contract })
  if (includeQueries) {
    params.set('screen_queries', queryVersion)
    if (screenQueryMarkers.length) params.set('screen_query_markers', screenQueryMarkers.join(','))
  }
  const endpoint = `${functions}atlas-startup-refresh?${params}`
  let loaded
  function loadProcessor() {
    if (!loaded) {
      const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('ACTIONS_ID_TOKEN_')))
      execFileSync('npm', ['ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: processor, env, stdio: 'ignore' })
      loaded = import(pathToFileURL(resolve(processor, entry)).href)
    }
    return loaded
  }
  // A release can add screen fields while keeping the compatible checkpoint contract.
  let forceQueries = process.env.ATLAS_STARTUP_FORCE_SCREEN_QUERIES === 'true'
  for (;;) {
    const result = await refreshBatch({ contract, includeQueries, forceQueries, endpoint, loadProcessor })
    if (!result) break
    // A conflicting save requires another attempt within the same deadline.
    if (result.refreshedQueries) forceQueries = false
    if (result !== true && !result.hadActions) break
    if (Date.now() >= deadline) {
      console.log('ATLAS: la siguiente ejecución continuará desde el último lote confirmado.')
      return
    }
  }
}

main().catch(error => {
  console.error(`ATLAS: ${error.message}`)
  process.exitCode = 1
})
