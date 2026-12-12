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

function queryParts(pages, maxPages = Infinity) {
  const parts = []
  let pending = [], size = 0
  for (const page of pages) {
    const bytes = Buffer.byteLength(JSON.stringify(page)) + 1
    if (bytes > maxQueryPart) throw Error('A screen query exceeds the maximum part size')
    if (pending.length === maxPages || size + bytes > maxQueryPart) {
      parts.push(pending)
      pending = []
      size = 0
    }
    pending.push(page)
    size += bytes
  }
  if (pending.length) parts.push(pending)
  return parts
}

async function installQueryParts(endpoint, checkpoint, checkpoint_hash, pages) {
  const parts = queryParts(pages)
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

async function installStatementPages(endpoint, revision, queries) {
  const pages = queries.filter(page => page.resource === 'pagos-cuentas' || page.resource === 'pagos-cuenta')
  if (pages.filter(page => page.resource === 'pagos-cuentas' && page.key === '').length !== 1 ||
      pages.length > 50000) throw Error('Falta el directorio de Estados de cuenta')
  const submit = async (part, complete) => {
    const response = await installBatch(endpoint, JSON.stringify({ revision, expected: pages.length, pages: part, complete }))
    if (response.status === 409) return false
    if (!response.ok) throw Error('Statement projection HTTP ' + response.status)
    const stored = await response.json()
    if (stored.revision !== revision || (complete ? stored.status !== 'ready' : !['staged', 'ready'].includes(stored.status)))
      throw Error('Stored statement projection differs from the processed revision')
    return true
  }
  for (const part of queryParts(pages, 100)) {
    if (!await submit(part, false)) return false
  }
  return submit([], true)
}

// SHA-256 over the encoded bytes is independent of order, revision and case.
// Never replace the current header or source with a previous revision's values.
function witnessPacket(block, known) {
  const data = block?.fragment?.data
  if (!known.size || typeof data !== 'string' || data.length < 4096) return block
  const reuse = sha256(data)
  if (!known.has(reuse)) return block
  const fragment = { ...block.fragment }
  delete fragment.data
  return { ...block, fragment, reuse }
}

async function installPaymentWitness(endpoint, revision, witness, known) {
  if (witness?.encoding !== 'deflate-blocks-v1' || !Array.isArray(witness.blocks) || !witness.blocks.length)
    throw Error('Faltan los bloques compatibles de Pagos.')
  const { encoding, files, blocks } = witness
  const manifest = { revision, encoding, files, parts: blocks.length }
  const batchLimit = 6 * 1024 * 1024
  const batches = []
  let batch = [], start = 0, bytes = Buffer.byteLength(JSON.stringify(manifest)) + 100
  let reused = 0, avoided = 0
  for (const original of blocks) {
    const block = witnessPacket(original, known)
    if (block !== original) {
      reused++
      avoided += Buffer.byteLength(original.fragment.data)
    }
    const size = Buffer.byteLength(JSON.stringify(block)) + 1
    if (batch.length && bytes + size > batchLimit) {
      batches.push({ ...manifest, start, blocks: batch })
      start += batch.length
      batch = []
      bytes = Buffer.byteLength(JSON.stringify(manifest)) + 100
    }
    batch.push(block)
    bytes += size
    if (bytes > batchLimit) throw Error('Un bloque de compatibilidad supera el límite.')
  }
  if (batch.length) batches.push({ ...manifest, start, blocks: batch })
  // Keep maintenance from competing with interactive saves in three workers at once.
  for (const payload of batches) {
    const response = await installBatch(endpoint, JSON.stringify(payload))
    if (response.status === 409) return false
    if (!response.ok) throw Error('Payment compatibility witness HTTP ' + response.status)
    const stored = await response.json()
    if (stored.revision !== revision || !['staged', 'ready'].includes(stored.status)) return false
  }
  console.log(`ATLAS Pagos · ${reused} de ${blocks.length} bloques reutilizados · ${avoided} bytes omitidos · ${batches.length} lotes`)
  const response = await installBatch(endpoint, JSON.stringify({ ...manifest, start: null, blocks: [], complete: true }))
  if (response.status === 409) return false
  if (!response.ok) throw Error('Payment compatibility witness HTTP ' + response.status)
  const stored = await response.json()
  if (stored.revision !== revision || stored.status !== 'ready') throw Error('La revisión de los bloques de Pagos cambió.')
  return true
}

async function refreshBatch({ contract, sourceContract, includeQueries, endpoint, statementEndpoint, witnessMode, loadProcessor }) {
  const view = await request('la consulta de revisión', endpoint, { headers: await authorization() })
  if (!view.ok) throw Error(`Checkpoint status HTTP ${view.status}`)
  const snapshot = await view.json()
  const known = new Set()
  if (statementEndpoint) {
    const response = await request('la revisión de Estados de cuenta', statementEndpoint, { headers: await authorization() })
    if (!response.ok) throw Error('Statement projection status HTTP ' + response.status)
    const current = await response.json()
    if (witnessMode && current.revision === snapshot.revision && Array.isArray(current.reuseV1))
      for (const digest of current.reuseV1) known.add(digest)
    if (current.revision > snapshot.revision) return true
    if (current.status === 'ready' && current.revision === snapshot.revision) return
    if (snapshot.target !== snapshot.revision || (witnessMode && snapshot.checkpoint !== snapshot.revision)) {
      console.log('ATLAS: Estados de cuenta esperan el próximo lote consolidado.')
      return
    }
  } else if (!snapshot.actions && (!includeQueries || snapshot.screen_queries_ready)) {
    console.log(`ATLAS: arranque al día en revisión ${snapshot.checkpoint}.`)
    return
  }

  const bounded = snapshot.checkpoint_batch === true
  const remote = bounded
    ? await request('la lectura del estado', `${endpoint}&checkpoint=${snapshot.checkpoint}&target=${snapshot.target}`,
      { headers: await authorization() })
    : await request('la lectura del estado', `${functions}atlas-demo-web/state?checkpoint=${sourceContract}&reader=operativas-3`, {
      headers: { 'X-ATLAS-Workspace': 'shared', Origin: 'https://demo.naraconsultores.com' },
    })
  if (!remote.ok) throw Error(`ATLAS state HTTP ${remote.status}`)
  const state = await remote.json()
  if (bounded && state === null) {
    console.log('ATLAS: otra ejecución avanzó el arranque. Consultando la revisión vigente.')
    return true
  }
  if (state?.checkpoint?.revision !== snapshot.checkpoint || state.checkpoint.contract !== sourceContract ||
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
  const refreshQueries = Boolean(statementEndpoint) ||
    includeQueries && !snapshot.screen_queries_ready && snapshot.target === snapshot.revision
  // Both processors use the same checkpoint encoding. Only the independent
  // projector reads the installed source contract without replacing it.
  const next = await buildStartupCheckpoint({ ...state, revision: snapshot.target,
    checkpoint: statementEndpoint ? { ...state.checkpoint, contract } : state.checkpoint,
    actions: state.actions.slice(0, snapshot.actions) }, readAsset,
    { includeQueries: refreshQueries, ...(statementEndpoint && { queryScope: witnessMode ? 'payment-witness' : 'statements' }) })
  if (witnessMode) {
    if (next.revision !== snapshot.target || next.contract !== contract)
      throw Error('La revisión de compatibilidad no coincide con el arranque consolidado.')
    const installed = await installPaymentWitness(statementEndpoint, next.revision, next.witness, known)
    if (installed) console.log(`ATLAS: bloques compatibles de Pagos preparados en revisión ${next.revision}.`)
    return !installed
  }
  if (next.revision !== snapshot.target || next.contract !== contract || !next.payload.startsWith('H4sI'))
    throw Error('Checkpoint result does not match the processed revision')
  if (refreshQueries && !Array.isArray(next.queries))
    throw Error('Checkpoint processor did not return screen queries')
  if (statementEndpoint) {
    const installed = await installStatementPages(statementEndpoint, next.revision, next.queries)
    if (installed) console.log(`ATLAS: Estados de cuenta de la candidata disponibles en revisión ${next.revision}.`)
    return !installed
  }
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
  return snapshot.actions > 0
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
  const witnessMode = process.env.ATLAS_STARTUP_PAYMENT_WITNESS === 'true'
  const statementMode = process.env.ATLAS_STARTUP_VERSIONED_STATEMENTS === '209' || witnessMode
  const sourceManifest = process.env.ATLAS_STARTUP_SOURCE_MANIFEST || resolve(root, 'atlas-checkpoint/manifest.json')
  const sourceContract = statementMode ? JSON.parse(await readFile(sourceManifest, 'utf8')).contract : contract
  if (!/^[a-f0-9]{64}$/.test(sourceContract)) throw Error('Invalid source checkpoint contract')
  const params = new URLSearchParams({ contract: sourceContract })
  if (includeQueries && !statementMode) {
    params.set('screen_queries', queryVersion)
    if (screenQueryMarkers.length) params.set('screen_query_markers', screenQueryMarkers.join(','))
  }
  const endpoint = `${functions}atlas-startup-refresh?${params}`
  const statementEndpoint = statementMode
    ? `${functions}atlas-startup-refresh-${witnessMode ? '239' : '209'}?${new URLSearchParams(witnessMode
      ? { contract: sourceContract, scope: 'payment-witness' } : { contract })}` : null
  let loaded
  function loadProcessor() {
    if (!loaded) {
      const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('ACTIONS_ID_TOKEN_')))
      execFileSync('npm', ['ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: processor, env, stdio: 'ignore' })
      loaded = import(pathToFileURL(resolve(processor, entry)).href)
    }
    return loaded
  }
  while (await refreshBatch({ contract, sourceContract, includeQueries, endpoint, statementEndpoint, witnessMode, loadProcessor })) {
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
