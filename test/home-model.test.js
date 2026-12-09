'use strict'

const { test } = require('node:test')
const assert = require('node:assert/strict')
const hm = require('../lib/home-model')

const NOW = Date.parse('2026-12-09T15:00:00.000Z')
const HOUR = 3600_000

function win (name, pct, extra = {}) {
  return { name, pct, when: 'dom, 13/12', severity: 'ok', startsAt: NOW - 24 * HOUR, resetsAt: NOW + 144 * HOUR, ...extra }
}

// ---------------------------------------------------------------- aneis concentricos

test('Claude: semana, 5 h e modelo, de fora para dentro', () => {
  const src = { key: 'claude', vm: { session: { pct: 22, severity: 'ok', countdown: '2 h 10' }, windows: [win('Semana toda', 72), win('Fable · semanal', 61)] } }
  const r = hm.ringRoles(src)
  assert.deepEqual(r.map(x => [x.role, x.pct]), [['semana', 72], ['5h', 22], ['modelo', 61]])
  assert.equal(r[0].name, 'Semana toda')
  assert.equal(r[1].label, '5 h')
})

test('fonte sem sessao de 5 h tem so os aneis que existem, mantendo o papel de cada um', () => {
  const r = hm.ringRoles({ key: 'grok', vm: { session: null, windows: [win('Semana', 48)] } })
  assert.deepEqual(r.map(x => x.role), ['semana'])
})

test('Kimi: a cota mensal vira anel "mes"; a semana, se houver, fica por fora', () => {
  const src = { key: 'kimi', vm: { session: { pct: 10, severity: 'ok' }, windows: [win('Semana', 30), win('Mês', 55)] } }
  assert.deepEqual(hm.ringRoles(src).map(x => [x.role, x.pct]), [['semana', 30], ['5h', 10], ['mes', 55]])
  const so = { key: 'kimi', vm: { session: null, windows: [win('Mês', 55)] } }
  assert.deepEqual(hm.ringRoles(so).map(x => [x.role, x.pct]), [['mes', 55]])
})

test('vm ausente ou vazio nao quebra', () => {
  assert.deepEqual(hm.ringRoles({ key: 'x', vm: null }), [])
  assert.deepEqual(hm.ringRoles({ key: 'x' }), [])
  assert.deepEqual(hm.ringRoles({ key: 'x', vm: { session: null, windows: [] } }), [])
})

test('maximo de tres aneis', () => {
  const src = { key: 'c', vm: { session: { pct: 1 }, windows: [win('a', 1), win('b', 2), win('c', 3), win('d', 4)] } }
  assert.equal(hm.ringRoles(src).length, 3)
})

test('percentual sem leitura (null) fica null, nao zero', () => {
  const r = hm.ringRoles({ key: 'x', vm: { session: null, windows: [win('Semana', null)] } })
  assert.equal(r[0].pct, null)
})

// ---------------------------------------------------------------- ritmo e veredito

test('ritmo: estoura, no ritmo e sobra, com os mesmos cortes de antes', () => {
  const w = (pct, elapsedFrac) => win('S', pct, { startsAt: NOW - elapsedFrac * 168 * HOUR, resetsAt: NOW + (1 - elapsedFrac) * 168 * HOUR })
  assert.equal(hm.pace(w(80, 0.4), NOW).label, 'estoura')
  assert.equal(hm.pace(w(40, 0.4), NOW).label, 'no ritmo')
  assert.equal(hm.pace(w(10, 0.4), NOW).label, 'sobra')
  assert.equal(hm.pace(w(80, 0.4), NOW).cls, 'bad')
  assert.equal(hm.pace(w(10, 0.4), NOW).cls, 'low')
  assert.ok(Math.abs(hm.pace(w(40, 0.4), NOW).elapsed - 40) < 0.01)
})

test('ritmo: sem datas ou sem percentual nao ha veredito', () => {
  assert.equal(hm.pace({ name: 'x', pct: 10 }, NOW), null)
  assert.equal(hm.pace(win('x', null), NOW), null)
})

test('veredito da fonte e o ritmo do anel de fora', () => {
  const src = { key: 'claude', vm: { session: { pct: 22 }, windows: [win('Semana toda', 90, { startsAt: NOW - 0.4 * 168 * HOUR, resetsAt: NOW + 0.6 * 168 * HOUR })] } }
  assert.equal(hm.verdict(hm.ringRoles(src), NOW).label, 'estoura')
  assert.equal(hm.verdict([], NOW), null)
})

// ---------------------------------------------------------------- cartoes esperando voce

test('ate 6 itens esperando: todos viram cartao', () => {
  const items = Array.from({ length: 6 }, (_, i) => ({ titulo: 't' + i }))
  const r = hm.waitingSlots(items, 6, 6)
  assert.equal(r.items.length, 6)
  assert.equal(r.extra, 0)
})

test('mais de 6: o sexto cartao vira +N esperando', () => {
  const items = Array.from({ length: 9 }, (_, i) => ({ titulo: 't' + i }))
  const r = hm.waitingSlots(items, 9, 6)
  assert.equal(r.items.length, 5)
  assert.equal(r.extra, 4)
})

test('o total vem da contagem verdadeira, mesmo com a lista cortada em 50', () => {
  const items = Array.from({ length: 50 }, (_, i) => ({ titulo: 't' + i }))
  const r = hm.waitingSlots(items, 73, 6)
  assert.equal(r.items.length, 5)
  assert.equal(r.extra, 68)
})

test('nenhum item', () => {
  assert.deepEqual(hm.waitingSlots([], 0, 6), { items: [], extra: 0 })
})

// ---------------------------------------------------------------- avatares

test('nome do avatar quebra em ate 2 linhas em vez de cortar', () => {
  assert.equal(hm.avatarName('MausBot Visão'), 'MausBot\nVisão')
  assert.equal(hm.avatarName('Claude Code'), 'Claude\nCode')
  assert.equal(hm.avatarName('Codex'), 'Codex')
  assert.equal(hm.avatarName('Um Nome Bem Comprido Demais'), 'Um\nNome Bem C…')
  assert.equal(hm.avatarName(''), '')
  assert.equal(hm.avatarName(null), '')
})

test('ate 5 avatares e depois +N', () => {
  const p = Array.from({ length: 8 }, (_, i) => ({ nome: 'P' + i }))
  const r = hm.avatarList(p, 5)
  assert.equal(r.shown.length, 5)
  assert.equal(r.rest, 3)
  assert.deepEqual(hm.avatarList(p.slice(0, 5), 5), { shown: p.slice(0, 5), rest: 0 })
  assert.deepEqual(hm.avatarList([], 5), { shown: [], rest: 0 })
})

// ---------------------------------------------------------------- recomendacao

test('recomendacao: verbos curtos, contagem do que pede acao e o pior primeiro', () => {
  const reco = [
    { key: 'claude', label: 'Claude', level: 'ok', text: 'x' },
    { key: 'codex', label: 'Codex', level: 'low', text: 'y' },
    { key: 'grok', label: 'Grok', level: 'bad', text: 'z' },
    { key: 'kimi', label: 'Kimi', level: 'wait', text: 'w' }
  ]
  const r = hm.recoSummary(reco)
  assert.equal(r.count, 2)
  assert.equal(r.worst, 'bad')
  assert.equal(r.line, 'Grok: subir · Codex: descer · Claude: manter · Kimi: coletando dados')
})

test('recomendacao vazia ou ausente', () => {
  assert.equal(hm.recoSummary(null), null)
  assert.equal(hm.recoSummary([]), null)
})

// ---------------------------------------------------------------- idade com palavra

test('detalhe do cartao esperando: plataforma, idade e palavra (urgente, atrasado) e nivel de cor', () => {
  assert.deepEqual(hm.waitingDetail({ plataforma: 'Claude Code', idadeTexto: 'há 17 h', nivel: 'crit' }),
    { text: 'Claude Code · há 17 h · urgente', tone: 'crit' })
  assert.deepEqual(hm.waitingDetail({ plataforma: 'GrokBot', idadeTexto: 'há 3 h', nivel: 'warn' }),
    { text: 'GrokBot · há 3 h · atrasado', tone: 'warn' })
  assert.deepEqual(hm.waitingDetail({ plataforma: 'Codex', idadeTexto: 'há 8 min', nivel: 'ok' }),
    { text: 'Codex · há 8 min', tone: 'info' })
  assert.deepEqual(hm.waitingDetail({ plataforma: '', idadeTexto: '', nivel: 'ok' }), { text: 'esperando você', tone: 'info' })
})
