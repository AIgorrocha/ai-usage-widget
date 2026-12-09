'use strict'

// Cota mensal da pagina de assinatura. Nao aceita o token do Kimi Code.
// O site guarda a sessao em cookie (httpOnly). O access_token do localStorage,
// quando existe, e so o fallback e se renova com o refresh_token.
const { UsageError } = require('./usage')

const DEFAULT_HOST = 'https://www.kimi.ai'
const TIMEOUT_MS = 10_000
const SKEW_MS = 60_000
const ALLOWED_HOSTS = new Set([
  'https://kimi.ai',
  'https://www.kimi.ai',
  'https://kimi.com',
  'https://www.kimi.com'
])

const STATS_PATH = '/apiv2/kimi.gateway.membership.v2.MembershipService/GetSubscriptionStats'
const SUB_PATH = '/apiv2/kimi.gateway.membership.v2.MembershipService/GetSubscription'

function resolveHost (value) {
  const raw = value || process.env.CLAUDE_WIDGET_KIMI_WEB_HOST || DEFAULT_HOST
  let origin
  try {
    origin = new URL(raw).origin
  } catch {
    throw new UsageError('BAD_HOST', 'Host da conta do Kimi não é aceito.')
  }
  if (!ALLOWED_HOSTS.has(origin)) {
    throw new UsageError('BAD_HOST', 'Host da conta do Kimi não é aceito.')
  }
  // kimi.ai sem www recusou o POST da cota (405). A API responde em www.
  if (origin === 'https://kimi.ai') return 'https://www.kimi.ai'
  if (origin === 'https://kimi.com') return 'https://www.kimi.com'
  return origin
}

function jwtExpMs (token) {
  const part = typeof token === 'string' ? token.split('.')[1] : ''
  if (!part) return null
  try {
    const json = JSON.parse(Buffer.from(part, 'base64url').toString('utf8'))
    return typeof json.exp === 'number' ? json.exp * 1000 : null
  } catch {
    return null
  }
}

function pick (obj, camel, snake) {
  if (!obj || typeof obj !== 'object') return undefined
  if (obj[camel] != null) return obj[camel]
  return obj[snake]
}

function toNumber (v) {
  const n = typeof v === 'string' ? Number(v) : v
  return Number.isFinite(n) ? n : null
}

function toMembership (stats, sub) {
  const bal = pick(stats, 'subscriptionBalance', 'subscription_balance') || {}
  const subscription = sub && (sub.subscription || null)
  const goods = subscription && subscription.goods
  const title = goods && typeof goods.title === 'string' ? goods.title : ''
  return {
    usedRatio: toNumber(pick(bal, 'amountUsedRatio', 'amount_used_ratio')),
    expireTime: pick(bal, 'expireTime', 'expire_time') || null,
    cycleStart: subscription && (subscription.currentStartTime || subscription.current_start_time) || null,
    plan: title || null
  }
}

async function postJson (url, accessToken, fetchImpl = fetch) {
  const headers = {
    Accept: 'application/json',
    'Content-Type': 'application/json'
  }
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`
  let res
  try {
    res = await fetchImpl(url, {
      method: 'POST',
      headers,
      body: '{}',
      signal: AbortSignal.timeout(TIMEOUT_MS)
    })
  } catch (err) {
    const code = err.name === 'TimeoutError' ? 'TIMEOUT' : 'OFFLINE'
    throw new UsageError(code, 'Não foi possível falar com a conta do site do Kimi.')
  }
  if (res.status === 401 || res.status === 403) {
    throw new UsageError('TOKEN_EXPIRED', 'O login do site do Kimi não é mais aceito.')
  }
  if (!res.ok) {
    throw new UsageError('HTTP_ERROR', `A conta do site do Kimi respondeu ${res.status}.`)
  }
  try {
    return await res.json()
  } catch {
    throw new UsageError('BAD_RESPONSE', 'A conta do site do Kimi não devolveu um JSON válido.')
  }
}

function fetchStats (accessToken, host, fetchImpl) {
  return postJson(resolveHost(host) + STATS_PATH, accessToken, fetchImpl)
}

function fetchSubscription (accessToken, host, fetchImpl) {
  return postJson(resolveHost(host) + SUB_PATH, accessToken, fetchImpl)
}

async function refreshAccess (refreshToken, host) {
  const url = resolveHost(host) + '/api/auth/token/refresh'
  let res
  try {
    res = await fetch(url, {
      headers: { Authorization: `Bearer ${refreshToken}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(TIMEOUT_MS)
    })
  } catch (err) {
    const code = err.name === 'TimeoutError' ? 'TIMEOUT' : 'OFFLINE'
    throw new UsageError(code, 'Não foi possível renovar o login do site do Kimi.')
  }
  let data = {}
  try { data = await res.json() } catch { /* trata pelo status */ }
  if (res.status === 401 || res.status === 403) {
    throw new UsageError('TOKEN_EXPIRED', 'O login do site do Kimi não é mais aceito.')
  }
  if (!res.ok || typeof data.access_token !== 'string' || data.access_token === '') {
    throw new UsageError('HTTP_ERROR', `A renovação do login do site do Kimi respondeu ${res.status}.`)
  }
  return data
}

async function ensureAccess (creds, now = Date.now()) {
  const exp = jwtExpMs(creds.accessToken)
  if (creds.accessToken && (exp == null || now < exp - SKEW_MS)) return creds
  if (!creds.refreshToken) {
    throw new UsageError('TOKEN_EXPIRED', 'O login do site do Kimi expirou.')
  }
  const data = await refreshAccess(creds.refreshToken, creds.host)
  return {
    accessToken: data.access_token,
    refreshToken: typeof data.refresh_token === 'string' && data.refresh_token ? data.refresh_token : creds.refreshToken,
    host: creds.host
  }
}

module.exports = {
  resolveHost,
  jwtExpMs,
  toMembership,
  fetchStats,
  fetchSubscription,
  refreshAccess,
  ensureAccess,
  DEFAULT_HOST,
  ALLOWED_HOSTS,
  STATS_PATH,
  SUB_PATH
}
