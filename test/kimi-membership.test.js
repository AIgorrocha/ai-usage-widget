'use strict'

const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const { parse, readCreds, writeCreds } = require('../lib/kimi-web-creds')
const { CredsError } = require('../lib/creds')
const { resolveHost, jwtExpMs, toMembership, fetchStats } = require('../lib/kimi-membership')

function jwt (exp) {
  const body = Buffer.from(JSON.stringify({ exp })).toString('base64url')
  return `eyJhbGciOiJFUzI1NiJ9.${body}.sig`
}

test('kimi web: host da conta so aceita o site oficial', () => {
  assert.equal(resolveHost('https://www.kimi.ai/settings/subscription'), 'https://www.kimi.ai')
  assert.equal(resolveHost('https://kimi.ai'), 'https://www.kimi.ai')
  assert.throws(() => resolveHost('https://evil.example'), err => err.code === 'BAD_HOST')
})

test('kimi web: le so o exp do token, sem outros campos', () => {
  assert.equal(jwtExpMs(jwt(1_800_000_000)), 1_800_000_000_000)
  assert.equal(jwtExpMs('nao-e-jwt'), null)
})

test('kimi web: stats da assinatura viram cota mensal e nome do plano', () => {
  const m = toMembership(
    { subscriptionBalance: { amountUsedRatio: 0.2405, expireTime: '2026-11-01T19:06:00Z' } },
    { subscription: { goods: { title: 'Moderato' }, currentStartTime: '2026-10-01T19:06:00Z' } }
  )
  assert.equal(m.usedRatio, 0.2405)
  assert.equal(m.plan, 'Moderato')
  assert.equal(m.expireTime, '2026-11-01T19:06:00Z')
  assert.equal(m.cycleStart, '2026-10-01T19:06:00Z')
})

test('kimi web: campo em snake_case tambem vale', () => {
  const m = toMembership(
    { subscription_balance: { amount_used_ratio: '0.5', expire_time: '2026-11-01T00:00:00Z' } },
    null
  )
  assert.equal(m.usedRatio, 0.5)
  assert.equal(m.plan, null)
})

test('kimi web: pedido com cookie nao envia Authorization', async () => {
  let auth
  let url = ''
  const fake = async (target, opts) => {
    url = target
    auth = opts.headers.Authorization
    return {
      ok: true,
      status: 200,
      json: async () => ({ subscriptionBalance: { amountUsedRatio: 0.2405 } })
    }
  }
  const stats = await fetchStats('', 'https://www.kimi.ai', fake)
  assert.equal(auth, undefined)
  assert.equal(url, 'https://www.kimi.ai/apiv2/kimi.gateway.membership.v2.MembershipService/GetSubscriptionStats')
  assert.equal(stats.subscriptionBalance.amountUsedRatio, 0.2405)
})

test('kimi web: credencial grava e le sem vazar no erro', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kimi-web-'))
  const file = path.join(dir, 'kimi-web.json')
  writeCreds(file, { accessToken: 'acc-teste', refreshToken: 'ref-teste', host: 'https://www.kimi.ai' })
  const c = readCreds(file)
  assert.equal(c.accessToken, 'acc-teste')
  assert.equal(c.refreshToken, 'ref-teste')
  assert.equal(c.host, 'https://www.kimi.ai')
  assert.throws(() => parse('{"nada":1}'), err => err instanceof CredsError && err.code === 'BAD_SHAPE')
  fs.rmSync(dir, { recursive: true, force: true })
})
