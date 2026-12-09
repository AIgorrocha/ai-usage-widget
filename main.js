'use strict'

const path = require('node:path')
const os = require('node:os')
const fs = require('node:fs')
const {
  app, BrowserWindow, Tray, Menu, ipcMain, screen, session,
  nativeTheme, powerMonitor, shell, nativeImage, Notification
} = require('electron')

const { readCreds, CredsError } = require('./lib/creds')
const { fetchUsage, UsageError } = require('./lib/usage')
const { toViewModel, worstSeverity } = require('./lib/view-model')
const codexCreds = require('./lib/codex-creds')
const { fetchCodexUsage } = require('./lib/codex-usage')
const { toCodexViewModel } = require('./lib/codex-view-model')
const kimiCreds = require('./lib/kimi-creds')
const kimiOauth = require('./lib/kimi-oauth')
const { fetchKimiUsage } = require('./lib/kimi-usage')
const { toKimiViewModel } = require('./lib/kimi-view-model')
const kimiWeb = require('./lib/kimi-web-creds')
const kimiMembership = require('./lib/kimi-membership')
const grokCreds = require('./lib/grok-creds')
const { fetchGrokUsage } = require('./lib/grok-usage')
const { toGrokViewModel } = require('./lib/grok-view-model')
const windowState = require('./lib/window-state')
const dock = require('./lib/dock')
const autostart = require('./lib/autostart')
const tokenUsage = require('./lib/token-usage')
const history = require('./lib/history')
const orq = require('./lib/orquestrador')
const { nextBackoff, BASE_MS: POLL_BASE_MS } = require('./lib/poll-policy')

// A aba de tokens le arquivos do disco, nao a API: ritmo proprio, e so quando aberta.
const TOKENS_REFRESH_MS = 60_000

// O quadro do orquestrador e relido a cada 30 s (arquivo local de ~7 KB, sem rede).
const ORQ_REFRESH_MS = 30_000

const WIDTH = 600 // gaveta cheia: linha de avatares e aneis, heroi, indicadores e grade de cartoes
const WIDTH_COMPACT = 380 // so aneis e indicadores

// Aparencia fixa nos tons creme do mockup. Para voltar a acompanhar o Windows,
// troque por: () => nativeTheme.shouldUseDarkColors ? 'dark' : 'light'
const theme = () => 'dark'

let win = null
let tray = null
let dockWins = []
let docked = false
const DOCK_W = 14
const DOCK_H = 96
let state = null
let pollTimer = null
let tickTimer = null
let appliedHeight = 0
let quitting = false

const runtime = {
  raw: null,        // ultima resposta crua boa
  vm: null,         // modelo derivado
  at: null,         // quando a resposta chegou
  status: 'loading',
  message: null,
  stale: false,
  plan: null,
  backoff: POLL_BASE_MS,
  tokens: null,      // agregado por modelo da janela de 7 dias
  tokensAt: 0,
  tokensBusy: false
}

const codexRuntime = {
  raw: null,
  vm: null,
  at: null,
  status: 'loading',
  message: null,
  stale: false,
  plan: null,
  backoff: POLL_BASE_MS,
  available: true // vira false so quando o Codex CLI nunca rodou nesta maquina
}
let codexPollTimer = null

const kimiRuntime = {
  raw: null,
  vm: null,
  at: null,
  status: 'loading',
  message: null,
  stale: false,
  plan: null,
  backoff: POLL_BASE_MS,
  available: true, // vira false so quando o Kimi Code CLI nunca logou nesta maquina
  refreshing: false, // trava reentrancia: 7 caminhos chamam refreshKimi, e cada refresh de token rotaciona o par no disco
  membership: null, // cota mensal do site; o token do Code nao enxerga esse numero
  webStatus: null, // null | missing | ok | expired | error | offline
  webBusy: false
}
const KIMI_WEB_PARTITION = 'persist:kimi-web'
let kimiLoginWin = null
let kimiLoginTimer = null
let kimiLoginOffered = false
let kimiPollTimer = null

const grokRuntime = {
  raw: null,
  vm: null,
  at: null,
  status: 'loading',
  message: null,
  stale: false,
  plan: null,
  backoff: POLL_BASE_MS,
  available: true // vira false so quando o Grok Build nunca logou nesta maquina
}
let grokPollTimer = null

// Quadro do orquestrador: guarda o JSON cru e normaliza a cada push, para a idade andar sozinha.
const orqRuntime = {
  raw: null,        // ultimo arquivo bom
  status: null,     // null (ainda nao leu) | ok | ausente | quebrado
  at: null,
  lastCount: null,  // "Esperando voce" da ultima leitura fresca: base do aviso
  available: true,
  backoff: ORQ_REFRESH_MS
}
let orqTimer = null
let orqSignature = null
const liveNotifications = new Set() // sem isso o coletor de lixo derruba a notificacao antes do clique

function activeRuntime () {
  if (state.source === 'codex') return codexRuntime
  if (state.source === 'kimi') return kimiRuntime
  if (state.source === 'grok') return grokRuntime
  return runtime
}

// ---------------------------------------------------------------- cache

function cacheFile (name) {
  return path.join(app.getPath('userData'), name)
}

// Registro curto do app (nada de credencial, so eventos nossos): ajuda a provar que subiu sem erro.
function log (msg) {
  try {
    const f = cacheFile('ai-usage.log')
    fs.mkdirSync(app.getPath('userData'), { recursive: true })
    if (fs.existsSync(f) && fs.statSync(f).size > 256 * 1024) fs.renameSync(f, f + '.1')
    fs.appendFileSync(f, `${new Date().toISOString()} ${msg}
`)
  } catch { /* log e conveniencia */ }
}

function saveCache () {
  if (!runtime.vm) return
  try {
    fs.mkdirSync(app.getPath('userData'), { recursive: true })
    fs.writeFileSync(cacheFile('last-usage.json'), JSON.stringify({ vm: runtime.vm, at: runtime.at, plan: runtime.plan }))
  } catch { /* cache e conveniencia, nao requisito */ }
}

// Abrir ja com numero, mesmo antes da primeira resposta. Sempre marcado como velho.
function loadCache () {
  try {
    const c = JSON.parse(fs.readFileSync(cacheFile('last-usage.json'), 'utf8'))
    if (c && c.vm) {
      runtime.vm = c.vm
      runtime.at = c.at
      runtime.plan = c.plan
      runtime.stale = true
    }
  } catch { /* primeira execucao */ }
}

function saveCodexCache () {
  if (!codexRuntime.vm) return
  try {
    fs.mkdirSync(app.getPath('userData'), { recursive: true })
    fs.writeFileSync(cacheFile('last-codex-usage.json'), JSON.stringify({ vm: codexRuntime.vm, at: codexRuntime.at, plan: codexRuntime.plan }))
  } catch { /* cache e conveniencia, nao requisito */ }
}

function loadCodexCache () {
  try {
    const c = JSON.parse(fs.readFileSync(cacheFile('last-codex-usage.json'), 'utf8'))
    if (c && c.vm) {
      codexRuntime.vm = c.vm
      codexRuntime.at = c.at
      codexRuntime.plan = c.plan
      codexRuntime.stale = true
    }
  } catch { /* primeira execucao */ }
}

function saveKimiCache () {
  if (!kimiRuntime.vm) return
  try {
    fs.mkdirSync(app.getPath('userData'), { recursive: true })
    fs.writeFileSync(cacheFile('last-kimi-usage.json'), JSON.stringify({
      vm: kimiRuntime.vm,
      at: kimiRuntime.at,
      plan: kimiRuntime.plan,
      membership: kimiRuntime.membership
    }))
  } catch { /* cache e conveniencia, nao requisito */ }
}

function loadKimiCache () {
  try {
    const c = JSON.parse(fs.readFileSync(cacheFile('last-kimi-usage.json'), 'utf8'))
    if (c && c.vm) {
      kimiRuntime.vm = c.vm
      kimiRuntime.at = c.at
      kimiRuntime.plan = c.plan
      kimiRuntime.membership = c.membership && typeof c.membership.usedRatio === 'number' ? c.membership : null
      kimiRuntime.stale = true
    }
  } catch { /* primeira execucao */ }
}

function saveGrokCache () {
  if (!grokRuntime.vm) return
  try {
    fs.mkdirSync(app.getPath('userData'), { recursive: true })
    fs.writeFileSync(cacheFile('last-grok-usage.json'), JSON.stringify({ vm: grokRuntime.vm, at: grokRuntime.at }))
  } catch { /* cache e conveniencia, nao requisito */ }
}

function loadGrokCache () {
  try {
    const c = JSON.parse(fs.readFileSync(cacheFile('last-grok-usage.json'), 'utf8'))
    if (c && c.vm) {
      grokRuntime.vm = c.vm
      grokRuntime.at = c.at
      grokRuntime.stale = true
    }
  } catch { /* primeira execucao */ }
}

// ---------------------------------------------------------------- ciclo

async function refresh () {
  let creds
  try {
    creds = readCreds()
  } catch (err) {
    return fail(err instanceof CredsError && err.code === 'NO_FILE' ? 'expired' : 'error', err.message)
  }

  runtime.plan = creds.plan

  // Vencido: nem vale gastar a requisicao, a resposta ja seria 401.
  if (creds.expired) {
    return fail('expired', null)
  }

  try {
    const raw = await fetchUsage(creds.token)
    runtime.raw = raw
    runtime.at = Date.now()
    runtime.vm = toViewModel(raw, runtime.at)
    runtime.status = 'ok'
    runtime.message = null
    runtime.stale = false
    runtime.backoff = nextBackoff(runtime.backoff, true)
    saveCache()
  } catch (err) {
    const code = err instanceof UsageError ? err.code : 'HTTP_ERROR'
    if (code === 'TOKEN_EXPIRED') return fail('expired', null)
    if (code === 'OFFLINE' || code === 'TIMEOUT') return fail('offline', null)
    return fail('error', err.message)
  }

  push()
  schedule()
}

function fail (status, message) {
  runtime.status = status
  runtime.message = message
  runtime.stale = true
  runtime.backoff = nextBackoff(runtime.backoff, false)
  push()
  schedule()
}

function schedule () {
  clearTimeout(pollTimer)
  // Janela escondida com icone estatico: nada muda na tela, nao ha o que buscar.
  if (win && !win.isVisible() && runtime.status === 'ok') return
  pollTimer = setTimeout(refresh, runtime.backoff)
}

// ---------------------------------------------------------------- codex

async function refreshCodex () {
  let creds
  try {
    creds = codexCreds.readCreds()
  } catch (err) {
    if (err.code === 'NO_FILE') {
      // Codex CLI nunca logou nesta maquina: nada pra mostrar, para de bater no disco.
      codexRuntime.available = false
      // A aba sumiu: se era ela que estava na tela, volta pra Claude, senao a
      // janela abre presa numa fonte escondida, travada em "lendo".
      if (state.source === 'codex') {
        state = { ...state, source: 'claude' }
        windowState.save(app, state)
      }
      push()
      return
    }
    return failCodex('error', err.message)
  }

  if (creds.expired) return failCodex('expired', null)
  if (codexRuntime.plan == null) codexRuntime.plan = creds.plan

  try {
    const raw = await fetchCodexUsage(creds.token)
    codexRuntime.raw = raw
    codexRuntime.at = Date.now()
    codexRuntime.vm = toCodexViewModel(raw, codexRuntime.at)
    if (typeof raw.plan_type === 'string') codexRuntime.plan = raw.plan_type
    codexRuntime.status = 'ok'
    codexRuntime.message = null
    codexRuntime.stale = false
    codexRuntime.backoff = nextBackoff(codexRuntime.backoff, true)
    saveCodexCache()
  } catch (err) {
    const code = err instanceof UsageError ? err.code : 'HTTP_ERROR'
    if (code === 'TOKEN_EXPIRED') return failCodex('expired', null)
    if (code === 'OFFLINE' || code === 'TIMEOUT') return failCodex('offline', null)
    return failCodex('error', err.message)
  }

  push()
  scheduleCodex()
}

function failCodex (status, message) {
  codexRuntime.status = status
  codexRuntime.message = message
  codexRuntime.stale = true
  codexRuntime.backoff = nextBackoff(codexRuntime.backoff, false)
  push()
  scheduleCodex()
}

function scheduleCodex () {
  clearTimeout(codexPollTimer)
  if (!codexRuntime.available) return
  if (win && !win.isVisible() && codexRuntime.status === 'ok') return
  codexPollTimer = setTimeout(refreshCodex, codexRuntime.backoff)
}

// ---------------------------------------------------------------- kimi

async function refreshKimi () {
  if (kimiRuntime.refreshing) return
  kimiRuntime.refreshing = true
  try {
    await refreshKimiInner()
    await refreshKimiWeb()
  } finally {
    kimiRuntime.refreshing = false
  }
}

async function refreshKimiInner () {
  let creds
  try {
    creds = kimiCreds.readCreds()
  } catch (err) {
    if (err.code === 'NO_FILE') {
      // Kimi Code CLI nunca logou nesta maquina: nada pra mostrar, para de bater no disco.
      kimiRuntime.available = false
      if (state.source === 'kimi') {
        state = { ...state, source: 'claude' }
        windowState.save(app, state)
      }
      push()
      return
    }
    return failKimi('error', err.message)
  }

  // Token dura so 15 min: quase toda leitura passa por aqui. Regrava o par
  // novo no arquivo do CLI real, senao o login dele quebra na proxima vez.
  let accessToken = creds.accessToken
  if (creds.expired) {
    try {
      const refreshed = await kimiOauth.refreshAccessToken(creds.refreshToken)
      kimiCreds.writeCreds(refreshed)
      accessToken = refreshed.access_token
    } catch (err) {
      const code = err instanceof kimiOauth.KimiOAuthError ? err.code : 'HTTP_ERROR'
      if (code === 'TOKEN_EXPIRED') return failKimi('expired', null)
      if (code === 'OFFLINE' || code === 'TIMEOUT') return failKimi('offline', null)
      return failKimi('error', err.message)
    }
  }

  try {
    const raw = await fetchKimiUsage(accessToken)
    kimiRuntime.raw = raw
    kimiRuntime.at = Date.now()
    kimiRuntime.vm = toKimiViewModel(raw, kimiRuntime.at, kimiRuntime.membership)
    kimiRuntime.status = 'ok'
    kimiRuntime.message = null
    kimiRuntime.stale = false
    kimiRuntime.backoff = nextBackoff(kimiRuntime.backoff, true)
    saveKimiCache()
  } catch (err) {
    const code = err instanceof UsageError ? err.code : 'HTTP_ERROR'
    if (code === 'TOKEN_EXPIRED') return failKimi('expired', null)
    if (code === 'OFFLINE' || code === 'TIMEOUT') return failKimi('offline', null)
    return failKimi('error', err.message)
  }

  push()
  scheduleKimi()
}

function failKimi (status, message) {
  kimiRuntime.status = status
  kimiRuntime.message = message
  kimiRuntime.stale = true
  kimiRuntime.backoff = nextBackoff(kimiRuntime.backoff, false)
  push()
  scheduleKimi()
}

function scheduleKimi () {
  clearTimeout(kimiPollTimer)
  if (!kimiRuntime.available) return
  if (win && !win.isVisible() && kimiRuntime.status === 'ok') return
  kimiPollTimer = setTimeout(refreshKimi, kimiRuntime.backoff)
}

function kimiWebFile () {
  return cacheFile('kimi-web.json')
}

function applyKimiVm () {
  if (!kimiRuntime.raw && !kimiRuntime.membership) return
  kimiRuntime.vm = toKimiViewModel(kimiRuntime.raw, Date.now(), kimiRuntime.membership)
  saveKimiCache()
}

function kimiCookieFetch (url, opts) {
  return session.fromPartition(KIMI_WEB_PARTITION).fetch(url, { ...opts, credentials: 'include' })
}

async function loadMembership (accessToken, host, fetchImpl) {
  const stats = await kimiMembership.fetchStats(accessToken, host, fetchImpl)
  let sub = null
  try { sub = await kimiMembership.fetchSubscription(accessToken, host, fetchImpl) } catch { /* plano e extra */ }
  const membership = kimiMembership.toMembership(stats, sub)
  if (membership.usedRatio == null) {
    throw new UsageError('BAD_RESPONSE', 'A conta do site do Kimi não devolveu a cota mensal.')
  }
  return membership
}

function storeMembership (membership) {
  kimiRuntime.membership = membership
  if (membership.plan) kimiRuntime.plan = membership.plan
  kimiRuntime.webStatus = 'ok'
  applyKimiVm()
}

async function refreshKimiWeb () {
  if (kimiRuntime.webBusy) {
    kimiRuntime.webDirty = true
    return
  }
  kimiRuntime.webBusy = true
  try {
    // A sessao do site fica em cookie da janela de login, nao num arquivo.
    try {
      storeMembership(await loadMembership('', kimiMembership.DEFAULT_HOST, kimiCookieFetch))
      return
    } catch (err) {
      const code = err && err.code
      if (code === 'OFFLINE' || code === 'TIMEOUT') {
        kimiRuntime.webStatus = kimiRuntime.membership ? 'ok' : 'offline'
        return
      }
      // 401 cai no arquivo. Sem codigo (a sessao do Electron falhou) tambem pede login.
      if (code && code !== 'TOKEN_EXPIRED') {
        kimiRuntime.webStatus = kimiRuntime.membership ? 'ok' : 'error'
        return
      }
    }

    let creds
    try {
      creds = kimiWeb.readCreds(kimiWebFile())
    } catch (err) {
      kimiRuntime.webStatus = err.code === 'NO_FILE' ? 'missing' : 'error'
      return
    }

    let fresh = creds
    try {
      fresh = await kimiMembership.ensureAccess(creds)
    } catch (err) {
      kimiRuntime.webStatus = err.code === 'OFFLINE' || err.code === 'TIMEOUT' ? 'offline' : 'expired'
      return
    }
    if (fresh.accessToken !== creds.accessToken || fresh.refreshToken !== creds.refreshToken) {
      kimiWeb.writeCreds(kimiWebFile(), fresh)
    }

    try {
      storeMembership(await loadMembership(fresh.accessToken, fresh.host))
    } catch (err) {
      if (err.code === 'TOKEN_EXPIRED' && fresh.refreshToken) {
        const data = await kimiMembership.refreshAccess(fresh.refreshToken, fresh.host)
        fresh = {
          accessToken: data.access_token,
          refreshToken: data.refresh_token || fresh.refreshToken,
          host: fresh.host
        }
        kimiWeb.writeCreds(kimiWebFile(), fresh)
        storeMembership(await loadMembership(fresh.accessToken, fresh.host))
      } else {
        throw err
      }
    }
  } catch (err) {
    const code = err && err.code
    if (code === 'TOKEN_EXPIRED') kimiRuntime.webStatus = 'expired'
    else if (code === 'OFFLINE' || code === 'TIMEOUT') kimiRuntime.webStatus = kimiRuntime.membership ? 'ok' : 'offline'
    else kimiRuntime.webStatus = 'error'
  } finally {
    kimiRuntime.webBusy = false
    if (kimiRuntime.webDirty) {
      kimiRuntime.webDirty = false
      refreshKimiWeb()
      return
    }
    offerKimiLogin()
    push()
  }
}

function kimiWebProbe () {
  const statsPath = JSON.stringify(kimiMembership.STATS_PATH)
  const subPath = JSON.stringify(kimiMembership.SUB_PATH)
  return `(async () => {
    const read = (key) => {
      let v = ''
      try { v = localStorage.getItem(key) || '' } catch (e) { return '' }
      if (v.charAt(0) === '[') {
        try {
          const a = JSON.parse(v)
          if (Array.isArray(a) && a.every(x => typeof x === 'string')) return a.join('.')
        } catch (e) {}
      }
      return v
    }
    const post = async (path) => {
      const res = await fetch(location.origin + path, {
        method: 'POST',
        credentials: 'include',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: '{}'
      })
      if (!res.ok) return null
      try { return await res.json() } catch (e) { return null }
    }
    let stats = null
    try { stats = await post(${statsPath}) } catch (e) { return null }
    const access = read('access_token')
    if (!stats && !access) return null
    let sub = null
    if (stats) { try { sub = await post(${subPath}) } catch (e) {} }
    return {
      access_token: access || '',
      refresh_token: access ? read('refresh_token') : '',
      stats,
      sub
    }
  })()`
}

function offerKimiLogin () {
  const needs = kimiRuntime.webStatus === 'missing' || kimiRuntime.webStatus === 'expired'
  if (!needs || kimiLoginOffered || !win || win.isDestroyed() || !win.isVisible()) return
  kimiLoginOffered = true
  openKimiWebLogin()
}

function openKimiWebLogin () {
  if (kimiLoginWin && !kimiLoginWin.isDestroyed()) {
    kimiLoginWin.focus()
    return
  }
  kimiLoginWin = new BrowserWindow({
    width: 980,
    height: 760,
    autoHideMenuBar: true,
    title: 'Entrar na conta do Kimi',
    webPreferences: {
      partition: KIMI_WEB_PARTITION,
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true
    }
  })
  const grab = async () => {
    if (!kimiLoginWin || kimiLoginWin.isDestroyed()) return
    let origin
    try { origin = kimiMembership.resolveHost(kimiLoginWin.webContents.getURL()) } catch { return }
    let data
    try { data = await kimiLoginWin.webContents.executeJavaScript(kimiWebProbe(), true) } catch { return }
    if (!data) return
    if (data.access_token) {
      kimiWeb.writeCreds(kimiWebFile(), {
        accessToken: data.access_token,
        refreshToken: data.refresh_token || '',
        host: origin
      })
    }
    if (data.stats) {
      const membership = kimiMembership.toMembership(data.stats, data.sub)
      if (membership.usedRatio != null) {
        storeMembership(membership)
        if (kimiLoginWin && !kimiLoginWin.isDestroyed()) kimiLoginWin.close()
        push()
        return
      }
    }
    if (!data.access_token) return
    if (kimiLoginWin && !kimiLoginWin.isDestroyed()) kimiLoginWin.close()
    refreshKimiWeb()
  }
  kimiLoginWin.webContents.on('did-finish-load', grab)
  kimiLoginTimer = setInterval(grab, 1500)
  kimiLoginWin.on('closed', () => {
    clearInterval(kimiLoginTimer)
    kimiLoginTimer = null
    kimiLoginWin = null
    push()
  })
  kimiLoginWin.loadURL(kimiMembership.DEFAULT_HOST + '/settings/subscription')
}

// ---------------------------------------------------------------- grok

async function refreshGrok () {
  let creds
  try {
    creds = grokCreds.readCreds()
  } catch (err) {
    if (err.code === 'NO_FILE') {
      // Grok Build nunca logou nesta maquina: nada pra mostrar, para de bater no disco.
      grokRuntime.available = false
      if (state.source === 'grok') {
        state = { ...state, source: 'claude' }
        windowState.save(app, state)
      }
      push()
      return
    }
    return failGrok('error', err.message)
  }

  // So leitura: o Grok Build renova o proprio token sozinho na proxima vez que
  // rodar. Igual ao Codex, nunca regravamos nada no auth.json de outra ferramenta.
  if (creds.expired) return failGrok('expired', null)

  try {
    const raw = await fetchGrokUsage(creds.token, creds.userId)
    grokRuntime.raw = raw
    grokRuntime.plan = (raw && typeof raw.subscriptionTier === 'string' ? raw.subscriptionTier : grokTierFromLog()) || grokRuntime.plan
    grokRuntime.at = Date.now()
    grokRuntime.vm = toGrokViewModel(raw, grokRuntime.at)
    grokRuntime.status = 'ok'
    grokRuntime.message = null
    grokRuntime.stale = false
    grokRuntime.backoff = nextBackoff(grokRuntime.backoff, true)
    saveGrokCache()
  } catch (err) {
    const code = err instanceof UsageError ? err.code : 'HTTP_ERROR'
    if (code === 'TOKEN_EXPIRED') return failGrok('expired', null)
    if (code === 'OFFLINE' || code === 'TIMEOUT') return failGrok('offline', null)
    return failGrok('error', err.message)
  }

  push()
  scheduleGrok()
}

function failGrok (status, message) {
  grokRuntime.status = status
  grokRuntime.message = message
  grokRuntime.stale = true
  grokRuntime.backoff = nextBackoff(grokRuntime.backoff, false)
  push()
  scheduleGrok()
}

// O billing nao traz o plano; o Grok CLI grava o subscriptionTier no log local.
// Le so o fim do arquivo e devolve o ultimo rotulo visto ("Heavy", "Plus"...).
function grokTierFromLog () {
  try {
    const f = path.join(os.homedir(), '.grok', 'logs', 'unified.jsonl')
    const size = fs.statSync(f).size
    const len = Math.min(size, 512 * 1024)
    const buf = Buffer.alloc(len)
    const fd = fs.openSync(f, 'r')
    fs.readSync(fd, buf, 0, len, size - len)
    fs.closeSync(fd)
    const all = [...buf.toString('utf8').matchAll(/"subscriptionTier":"([^"]+)"/g)]
    return all.length ? all[all.length - 1][1].replace(/^SuperGrok\s*/i, '').toLowerCase() : null
  } catch {
    return null
  }
}

function scheduleGrok () {
  clearTimeout(grokPollTimer)
  if (!grokRuntime.available) return
  if (win && !win.isVisible() && grokRuntime.status === 'ok') return
  grokPollTimer = setTimeout(refreshGrok, grokRuntime.backoff)
}

// ---------------------------------------------------------------- orquestrador

function readOrq () {
  const now = Date.now()
  const r = orq.readJson(orq.defaultFile())
  orqRuntime.at = now
  const before = orqSignature
  // Arquivo ausente apaga o quadro. Arquivo quebrado (gravacao em curso, disco) mantem o ultimo bom,
  // que envelhece sozinho e vira aviso de dado velho.
  if (r.status === 'ok') {
    orqRuntime.raw = r.raw
    orqRuntime.status = 'ok'
    checkOrqIncrease(now)
  } else if (r.status === 'ausente') {
    orqRuntime.raw = null
    orqRuntime.status = 'ausente'
  } else {
    orqRuntime.status = orqRuntime.raw ? 'ok' : 'quebrado'
  }
  // Uma linha no log so quando algo muda (leitura a cada 30 s nao enche o arquivo).
  const view = orqRuntime.raw ? orq.normalize(orqRuntime.raw, now) : null
  orqSignature = view ? `ok esperando=${view.contagens.esperando} rodando=${view.contagens.rodando} parado=${view.contagens.parado} velho=${view.velho}` : r.status
  if (orqSignature !== before) log('orquestrador: ' + orqSignature)
  push()
}

function checkOrqIncrease (now) {
  const view = orq.normalize(orqRuntime.raw, now)
  if (!view || view.velho) return // dado velho nao serve nem de base nem de gatilho
  const n = view.contagens.esperando
  if (orq.shouldNotify(orqRuntime.lastCount, n, state.orqNotify)) notifyOrq(n)
  orqRuntime.lastCount = n
}

function notifyOrq (n) {
  try {
    if (!Notification.isSupported()) return
    const note = new Notification({ title: 'AI Usage', body: orq.notificationText(n) })
    liveNotifications.add(note)
    const done = () => liveNotifications.delete(note)
    note.on('click', () => { done(); showOrqTab() })
    note.on('close', done)
    note.show()
  } catch (err) {
    console.error('aviso:', err.message)
  }
}

function showOrqTab () {
  if (!win || win.isDestroyed()) return
  if (!win.isVisible()) expandWidget()
  else win.focus()
  setSource('orquestrador')
}

// O que a tela recebe: estado simples + quadro ja normalizado pelo relogio de agora.
function orqPayload (now) {
  const base = { notify: !!state.orqNotify }
  if (orqRuntime.raw) return { ...base, estado: 'ok', view: orq.normalize(orqRuntime.raw, now) }
  if (orqRuntime.status == null) return { ...base, estado: 'carregando', view: null }
  return { ...base, estado: 'sem_dados', motivo: orqRuntime.status, view: null }
}

// Vista "Todos": um resumo por fonte disponivel, so o que a tela combinada precisa.
function allSources () {
  const list = [['claude', runtime], ['codex', codexRuntime], ['grok', grokRuntime], ['kimi', kimiRuntime]]
  return list.filter(([k, r]) => k === 'claude' || r.available).map(([k, r]) => ({
    key: k, label: SOURCE_LABEL[k], plan: r.plan, vm: r.vm, status: r.status, stale: r.stale, age: r.at ? Date.now() - r.at : null
  }))
}

let hist = null
function historyFile () { return cacheFile('history.json') }
// Registra a semana corrente de cada janela e fecha a anterior quando o reset muda.
function trackHistory (sources) {
  if (!hist) hist = history.load(historyFile())
  if (history.record(hist, sources)) history.save(historyFile(), hist)
  return history.recommend(hist, sources)
}

// Barras das ultimas semanas da janela principal da fonte (do historico que o app ja guarda).
function weeklyFor (source) {
  const r = SOURCE_RUNTIME[source] && SOURCE_RUNTIME[source]()
  const w = r && r.vm && r.vm.windows && r.vm.windows.find(x => x.name !== 'Mês')
  const e = w && hist && hist[`${source}|${w.name}`]
  if (!e) return null
  const pcts = e.weeks.map(x => x.pct)
  if (e.current) pcts.push(e.current.pct)
  return pcts.slice(-8)
}

function lastReadAt () {
  const times = [runtime.at, codexRuntime.at, kimiRuntime.at, grokRuntime.at, orqRuntime.at].filter(Boolean)
  return times.length ? Math.max(...times) : null
}

function push () {
  if (win && !win.isDestroyed()) {
    const r = activeRuntime()
    const sources = allSources()
    win.webContents.send('state', {
      source: state.source,
      all: sources,
      reco: trackHistory(sources),
      weekly: weeklyFor(state.source),
      lastRead: lastReadAt(),
      codexAvailable: codexRuntime.available,
      kimiAvailable: kimiRuntime.available,
      kimiWeb: kimiRuntime.webStatus,
      grokAvailable: grokRuntime.available,
      orq: orqPayload(Date.now()),
      vm: r.vm,
      status: r.status,
      message: r.message,
      stale: r.stale,
      plan: r.plan,
      age: r.at ? Date.now() - r.at : null,
      compact: state.compact,
      pinned: state.pinned,
      tokens: runtime.tokens, // tokens por modelo: so o Claude tem
      tokenDays: state.tokenDays,
      tokensBusy: runtime.tokensBusy,
      theme: theme()
    })
  }
  updateTray()
}

// Uma fonte de verdade para a contagem regressiva: o modelo e rederivado do
// bruto a cada segundo, em vez de o renderer manter um relogio proprio.
function tick () {
  if (!win || !win.isVisible()) return
  if (runtime.status === 'ok' && runtime.raw) {
    runtime.vm = toViewModel(runtime.raw, Date.now())
  }
  if (codexRuntime.status === 'ok' && codexRuntime.raw) {
    codexRuntime.vm = toCodexViewModel(codexRuntime.raw, Date.now())
  }
  if ((kimiRuntime.status === 'ok' && kimiRuntime.raw) || kimiRuntime.membership) {
    kimiRuntime.vm = toKimiViewModel(kimiRuntime.raw, Date.now(), kimiRuntime.membership)
  }
  if (grokRuntime.status === 'ok' && grokRuntime.raw) {
    grokRuntime.vm = toGrokViewModel(grokRuntime.raw, Date.now())
  }
  if (!state.compact && state.source === 'claude') refreshTokens()
  push()
}

// ---------------------------------------------------------------- tokens

function tokenIndexFile () {
  return path.join(app.getPath('userData'), 'token-index.json')
}

// Roda so com a aba aberta. A leitura e assincrona por linha, entao a janela
// continua respondendo mesmo na primeira varredura, que e a cara.
async function refreshTokens (force = false) {
  if (runtime.tokensBusy) return
  if (!force && Date.now() - runtime.tokensAt < TOKENS_REFRESH_MS) return
  runtime.tokensBusy = true
  push() // acende o indicador: a primeira varredura de 90 dias demora alguns segundos
  try {
    runtime.tokens = await tokenUsage.collect(tokenIndexFile(), Date.now(), state.tokenDays)
    runtime.tokensAt = Date.now()
  } catch (err) {
    console.error('tokens:', err.message)
    runtime.tokens = { days: state.tokenDays, models: [], totalOutput: 0, at: Date.now() }
  } finally {
    runtime.tokensBusy = false
    push()
  }
}

// ---------------------------------------------------------------- bandeja

function trayIcon (severity) {
  const file = path.join(__dirname, 'assets', `tray-${severity}.png`)
  const img = nativeImage.createFromPath(file)
  return img.isEmpty() ? nativeImage.createEmpty() : img
}

const SOURCE_LABEL = { todos: 'Todos', claude: 'Claude', codex: 'Codex', kimi: 'Kimi', grok: 'Grok', orquestrador: 'Orquestrador' }

function trayTooltip () {
  const base = sourceTooltip()
  const view = orqRuntime.raw ? orq.normalize(orqRuntime.raw, Date.now()) : null
  if (!view) return base
  const extra = orq.notificationText(view.contagens.esperando) + (view.velho ? ' (dado velho)' : '')
  return (base + ' · ' + extra).slice(0, 127) // limite do tooltip do Windows
}

function sourceTooltip () {
  if (state.source === 'todos' || state.source === 'orquestrador') {
    const parts = allSources().filter(x => x.vm && x.vm.windows[0]).map(x => `${x.label} ${x.vm.windows[0].pct}%`)
    return parts.length ? 'AI Usage · ' + parts.join(' · ') : 'AI Usage'
  }
  const r = activeRuntime()
  const label = SOURCE_LABEL[state.source] || SOURCE_LABEL.claude
  if (!r.vm || (!r.vm.session && !r.vm.windows.length)) return `Consumo ${label}`
  const parts = [label]
  if (r.vm.session) parts.push(`Sessão ${r.vm.session.pct}%`)
  if (r.vm.windows[0]) parts.push(`${r.vm.windows[0].name} ${r.vm.windows[0].pct}%`)
  if (r.stale) parts.push('(valor antigo)')
  return parts.join(' · ')
}

// Pior severidade entre as fontes disponiveis, nao so a que esta na tela: o
// icone da bandeja precisa avisar mesmo com a outra aba fechada. Uma fonte
// disponivel mas com erro (token expirado, offline) tambem conta como aviso,
// senao o icone volta pra verde escondendo o problema.
function combinedSeverity () {
  const sevs = []
  if (runtime.status === 'ok' && runtime.vm) sevs.push(worstSeverity(runtime.vm))
  else sevs.push('warn')
  if (codexRuntime.available) {
    if (codexRuntime.status === 'ok' && codexRuntime.vm) sevs.push(worstSeverity(codexRuntime.vm))
    else sevs.push('warn')
  }
  if (kimiRuntime.available) {
    if (kimiRuntime.status === 'ok' && kimiRuntime.vm) sevs.push(worstSeverity(kimiRuntime.vm))
    else sevs.push('warn')
  }
  if (grokRuntime.available) {
    if (grokRuntime.status === 'ok' && grokRuntime.vm) sevs.push(worstSeverity(grokRuntime.vm))
    else sevs.push('warn')
  }
  if (sevs.includes('crit')) return 'crit'
  if (sevs.includes('warn')) return 'warn'
  return 'ok'
}

function paintDocks () {
  if (!docked) return
  const sev = combinedSeverity()
  for (const w of dockWins) {
    if (!w.isDestroyed()) w.webContents.send('dock-color', sev)
  }
}

function updateTray () {
  if (!tray) return
  tray.setImage(trayIcon(combinedSeverity()))
  tray.setToolTip(trayTooltip())
  tray.setContextMenu(buildMenu())
  paintDocks()
}

function setAutostart (on) {
  try {
    // __dirname, nao app.getAppPath(): este e sempre a pasta do main, independente
    // de como o Electron foi invocado.
    autostart.set(shell, on, process.execPath, app.isPackaged ? null : __dirname)
  } catch (err) {
    console.error('autostart:', err.message)
  }
  updateTray()
}

function buildMenu () {
  return Menu.buildFromTemplate([
    { label: win && win.isVisible() ? 'Ocultar' : 'Mostrar', click: toggleWindow },
    {
      label: 'Atualizar agora',
      click: () => {
        runtime.backoff = POLL_BASE_MS; refresh()
        if (codexRuntime.available) { codexRuntime.backoff = POLL_BASE_MS; refreshCodex() }
        if (kimiRuntime.available) { kimiRuntime.backoff = POLL_BASE_MS; refreshKimi() }
        if (grokRuntime.available) { grokRuntime.backoff = POLL_BASE_MS; refreshGrok() }
        readOrq()
      }
    },
    { type: 'separator' },
    {
      label: 'Avisar quando algo esperar por mim',
      type: 'checkbox',
      checked: !!state.orqNotify,
      click: item => setOrqNotify(item.checked)
    },
    {
      label: 'Iniciar com o Windows',
      type: 'checkbox',
      checked: autostart.isOn(),
      click: item => setAutostart(item.checked)
    },
    { type: 'separator' },
    { label: 'Sair', click: () => { quitting = true; app.quit() } }
  ])
}

// ---------------------------------------------------------------- janela

function hideDocks () {
  docked = false
  for (const w of dockWins) {
    if (!w.isDestroyed()) w.destroy()
  }
  dockWins = []
}

function showDocks () {
  hideDocks()
  docked = true
  const sev = combinedSeverity()
  for (const tab of dock.tabsForDisplays(screen.getAllDisplays(), DOCK_W, DOCK_H)) {
    const w = new BrowserWindow({
      x: tab.x,
      y: tab.y,
      width: tab.width,
      height: tab.height,
      frame: false,
      transparent: true,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      hasShadow: false,
      show: false,
      webPreferences: {
        preload: path.join(__dirname, 'dock-preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true
      }
    })
    w.setAlwaysOnTop(true, 'screen-saver')
    w.loadFile('dock.html', { query: { display: String(tab.id), sev } })
    w.once('ready-to-show', () => { if (!w.isDestroyed()) w.showInactive() })
    dockWins.push(w)
  }
}

function collapseWidget () {
  if (!win || win.isDestroyed()) return
  win.hide()
  showDocks()
  updateTray()
}

function expandWidget (displayId) {
  if (!win || win.isDestroyed()) return
  const id = Number(displayId)
  const displays = screen.getAllDisplays()
  const display = displays.find(d => d.id === id) || screen.getPrimaryDisplay()
  hideDocks()
  const area = display.workArea
  const width = state.compact ? WIDTH_COMPACT : WIDTH
  const height = appliedHeight || 430
  let x = state.x
  let y = state.y
  const onDisplay = x != null && y != null &&
    x + width > area.x && x < area.x + area.width &&
    y + height > area.y && y < area.y + area.height
  if (!onDisplay) {
    x = area.x + area.width - width - 16
    y = Math.round(area.y + Math.max(0, (area.height - height) / 2))
  }
  win.setPosition(Math.round(x), Math.round(y))
  refit()
  const [fx, fy] = win.getPosition()
  state = { ...state, x: fx, y: fy }
  windowState.save(app, state)
  win.show()
  win.focus()
  if (runtime.status !== 'ok' || Date.now() - (runtime.at || 0) > POLL_BASE_MS) refresh()
  else schedule()
  if (codexRuntime.available) {
    if (codexRuntime.status !== 'ok' || Date.now() - (codexRuntime.at || 0) > POLL_BASE_MS) refreshCodex()
    else scheduleCodex()
  }
  if (kimiRuntime.available) {
    if (kimiRuntime.status !== 'ok' || Date.now() - (kimiRuntime.at || 0) > POLL_BASE_MS) refreshKimi()
    else scheduleKimi()
  }
  if (grokRuntime.available) {
    if (grokRuntime.status !== 'ok' || Date.now() - (grokRuntime.at || 0) > POLL_BASE_MS) refreshGrok()
    else scheduleGrok()
  }
  updateTray()
}

function toggleWindow () {
  if (!win) return
  if (win.isVisible()) collapseWidget()
  else expandWidget()
}

// Reencaixa a janela inteira na area util do monitor: largura nova ou altura nova nao pode empurrar para fora da tela.
function refit () {
  if (!win || win.isDestroyed()) return
  const b = win.getBounds()
  const p = windowState.fitInto(b, screen.getAllDisplays().map(d => d.workArea))
  if (p.x !== b.x || p.y !== b.y) win.setPosition(p.x, p.y)
}

function applyWidth () {
  const w = state.compact ? WIDTH_COMPACT : WIDTH
  win.setContentSize(w, appliedHeight || 430)
  refit()
}

function createWindow () {
  const width = state.compact ? WIDTH_COMPACT : WIDTH
  const pos = windowState.placement(screen, state, width, 430)

  win = new BrowserWindow({
    width,
    height: 430,
    x: pos.x,
    y: pos.y,
    frame: false,
    resizable: false,
    maximizable: false,
    fullscreenable: false,
    alwaysOnTop: state.pinned,
    skipTaskbar: true,
    show: false,
    transparent: true, // cantos de baixo arredondados do painel
    hasShadow: false,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })

  win.loadFile('index.html')
  refit() // posicao salva com a largura de antes pode deixar a janela nova para fora da tela
  win.once('ready-to-show', () => { win.show(); push(); offerKimiLogin() })

  // 'moved' nao dispara quando o arrasto vem do app-region: o Chromium move a
  // janela por fora do caminho normal. 'move' dispara sempre; o debounce evita
  // gravar a cada pixel.
  let moveTimer = null
  const rememberPosition = () => {
    clearTimeout(moveTimer)
    moveTimer = setTimeout(() => {
      if (!win || win.isDestroyed()) return
      const [x, y] = win.getPosition()
      state = { ...state, x, y }
      windowState.save(app, state)
    }, 500)
  }
  win.on('move', rememberPosition)
  win.on('moved', rememberPosition)

  win.on('close', e => {
    if (quitting) return
    e.preventDefault()
    collapseWidget()
  })
}

// ---------------------------------------------------------------- ipc

const SOURCE_RUNTIME = { todos: () => runtime, claude: () => runtime, codex: () => codexRuntime, kimi: () => kimiRuntime, grok: () => grokRuntime, orquestrador: () => orqRuntime }
const SOURCE_REFRESH = { todos: () => { refresh(); if (codexRuntime.available) refreshCodex(); if (kimiRuntime.available) refreshKimi(); if (grokRuntime.available) refreshGrok(); readOrq() }, orquestrador: () => readOrq(), claude: () => refresh(), codex: () => refreshCodex(), kimi: () => refreshKimi(), grok: () => refreshGrok() }

ipcMain.on('refresh', () => {
  const r = SOURCE_RUNTIME[state.source]()
  r.backoff = POLL_BASE_MS
  SOURCE_REFRESH[state.source]()
})
ipcMain.on('hide', () => collapseWidget())
ipcMain.on('dock-expand', (_e, displayId) => expandWidget(displayId))
ipcMain.on('kimi-web-login', () => openKimiWebLogin())

function setSource (source) {
  if (!Object.hasOwn(SOURCE_RUNTIME, source)) return
  if (source !== 'claude' && source !== 'todos' && !SOURCE_RUNTIME[source]().available) return
  if (source === state.source) return
  state = { ...state, source }
  windowState.save(app, state)
  push()
  // Troca pra aba que ainda nao tem dado nenhum: busca na hora, sem esperar o ciclo.
  if (SOURCE_RUNTIME[source]().at == null) SOURCE_REFRESH[source]()
  if (source === 'claude') refreshTokens()
}

ipcMain.on('set-source', (_e, source) => setSource(source))

function setOrqNotify (on) {
  state = { ...state, orqNotify: !!on }
  windowState.save(app, state)
  push()
}

ipcMain.on('set-orq-notify', (_e, on) => setOrqNotify(on === true))

// Botao Abrir: o main nao confia no que o renderer mostra. Valida de novo (https valido) e
// so abre link que esta agora na lista Esperando voce do arquivo do orquestrador.
ipcMain.on('orq-open', (_e, url) => {
  const view = orqRuntime.raw ? orq.normalize(orqRuntime.raw, Date.now()) : null
  const safe = orq.allowedLink(url, view)
  if (!safe) return
  shell.openExternal(safe).catch(err => console.error('abrir link:', err.message))
})

ipcMain.on('toggle-pin', () => {
  state = { ...state, pinned: !state.pinned }
  win.setAlwaysOnTop(state.pinned)
  windowState.save(app, state)
  push()
})

ipcMain.on('toggle-compact', () => {
  state = { ...state, compact: !state.compact }
  windowState.save(app, state)
  applyWidth()
  push()
})

ipcMain.on('set-token-days', (_e, days) => {
  if (!tokenUsage.WINDOW_CHOICES.includes(days) || days === state.tokenDays) return
  state = { ...state, tokenDays: days }
  windowState.save(app, state)
  push()
  refreshTokens(true) // periodo novo: recalcula na hora, sem esperar o minuto
})

// A altura depende de quantas janelas semanais a API devolveu, entao quem manda e a tela.
ipcMain.on('height', (_e, height) => {
  if (!win || win.isDestroyed() || !height) return
  // Nunca mais alta que a area util do monitor onde a janela esta: com a aba de
  // tokens aberta em 90 dias a lista e longa, e a janela nao pode sair da tela.
  const area = screen.getDisplayMatching(win.getBounds()).workArea
  const h = Math.min(Math.round(height), area.height - 40)
  if (h === appliedHeight) return
  appliedHeight = h
  win.setContentSize(state.compact ? WIDTH_COMPACT : WIDTH, h)
  refit()
})

// ---------------------------------------------------------------- vida

process.on('uncaughtException', err => { console.error(err); log('erro nao tratado: ' + (err && err.message)) })
process.on('unhandledRejection', err => { console.error(err); log('promessa rejeitada: ' + (err && err.message)) })

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => { if (win) expandWidget() })

  app.whenReady().then(() => {
    app.setAppUserModelId('dev.giovanijunior.claude-widget')
    log(`iniciou versao ${app.getVersion()} (${app.isPackaged ? 'instalado' : 'dev'})`)

    const firstRun = !fs.existsSync(path.join(app.getPath('userData'), 'window-state.json'))
    state = { ...windowState.load(app), source: 'todos' }
    // Zero configuracao: no primeiro uso ja entra com o Windows. Desliga pelo menu da bandeja.
    if (firstRun && app.isPackaged) setAutostart(true)
    loadCache()
    loadCodexCache()
    loadKimiCache()
    loadGrokCache()
    createWindow()
    win.webContents.on('console-message', e => {
      // Electron novo manda um objeto; so erros da tela interessam.
      if (e && (e.level === 'error' || e.level === 3)) log('erro na tela: ' + String(e.message).slice(0, 300))
    })
    win.webContents.on('render-process-gone', (_e, d) => log('tela caiu: ' + (d && d.reason)))

    tray = new Tray(trayIcon('ok'))
    tray.on('click', toggleWindow)
    updateTray()

    const relayoutDocks = () => { if (docked) showDocks() }
    screen.on('display-added', relayoutDocks)
    screen.on('display-removed', relayoutDocks)
    screen.on('display-metrics-changed', relayoutDocks)

    refresh()
    refreshCodex()
    refreshKimi()
    refreshGrok()
    readOrq()
    orqTimer = setInterval(readOrq, ORQ_REFRESH_MS)
    tickTimer = setInterval(tick, 1000)

    const wakeAll = () => {
      runtime.backoff = POLL_BASE_MS; refresh()
      if (codexRuntime.available) { codexRuntime.backoff = POLL_BASE_MS; refreshCodex() }
      if (kimiRuntime.available) { kimiRuntime.backoff = POLL_BASE_MS; refreshKimi() }
      if (grokRuntime.available) { grokRuntime.backoff = POLL_BASE_MS; refreshGrok() }
      readOrq()
    }
    powerMonitor.on('resume', wakeAll)
    powerMonitor.on('unlock-screen', wakeAll)
    nativeTheme.on('updated', push)
  })

  app.on('window-all-closed', () => { /* vive na bandeja */ })
  app.on('before-quit', () => {
    quitting = true
    clearTimeout(pollTimer)
    clearTimeout(codexPollTimer)
    clearTimeout(kimiPollTimer)
    clearTimeout(grokPollTimer)
    clearInterval(kimiLoginTimer)
    clearInterval(tickTimer)
    clearInterval(orqTimer)
  })
}
