'use strict'

const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const orq = require('../lib/orquestrador')

// Relogio fixo: 12:00 em Sao Paulo.
const NOW = Date.parse('2026-12-09T15:00:00.000Z')
const iso = minAtras => new Date(NOW - minAtras * 60_000).toISOString()

function cartao (extra = {}) {
  return {
    titulo: 'Tarefa', plataforma: 'Claude Code', agente: 'Claude Code', idade_min: 5,
    espera_de: null, custo_dia_usd: null, link: null, atencao: false, ...extra
  }
}

function estado (cols = {}, extra = {}) {
  const nomes = { esperando_voce: 'Esperando você', rodando: 'Rodando', parado: 'Parado', feito_hoje: 'Feito hoje' }
  return {
    versao: 1,
    gerado_em: iso(1),
    dados_de: iso(1),
    sem_coleta: [],
    colunas: Object.keys(nomes).map(id => ({ id, nome: nomes[id], itens: cols[id] || [] })),
    uso: [],
    cotas_assinatura: null,
    tokens: null,
    ...extra
  }
}

// ---------------------------------------------------------------- normalizacao

test('conta cada coluna e entrega as listas com o campo certo', () => {
  const v = orq.normalize(estado({
    esperando_voce: [cartao({ titulo: 'Aprovar', link: 'https://x.ts.net/a' })],
    rodando: [cartao(), cartao()],
    parado: [cartao({ atencao: true })],
    feito_hoje: [cartao(), cartao(), cartao()]
  }), NOW)
  assert.deepEqual(v.contagens, { esperando: 1, rodando: 2, parado: 1, feito: 3 })
  assert.equal(v.esperando[0].titulo, 'Aprovar')
  assert.equal(v.esperando[0].plataforma, 'Claude Code')
  assert.equal(v.esperando[0].link, 'https://x.ts.net/a')
  assert.equal(v.parado[0].atencao, true)
  assert.equal(v.rodando.length, 2)
  assert.equal(v.feito.length, 3)
})

test('dado de 1 min atras nao e velho', () => {
  const v = orq.normalize(estado(), NOW)
  assert.equal(v.velho, false)
  assert.equal(v.idadeDadoMin, 1)
})

test('dado com mais de 10 min e velho; exatamente 10 ainda vale', () => {
  assert.equal(orq.normalize(estado({}, { gerado_em: iso(10), dados_de: iso(10) }), NOW).velho, false)
  assert.equal(orq.normalize(estado({}, { gerado_em: iso(11), dados_de: iso(11) }), NOW).velho, true)
})

test('vale a data mais antiga: coleta velha com arquivo recem gravado e velho', () => {
  const v = orq.normalize(estado({}, { gerado_em: iso(1), dados_de: iso(40) }), NOW)
  assert.equal(v.velho, true)
  assert.equal(v.idadeDadoMin, 40)
})

test('sem nenhuma coleta boa (dados_de nulo) conta como velho', () => {
  assert.equal(orq.normalize(estado({}, { dados_de: null }), NOW).velho, true)
})

test('sem datas nenhuma: velho, porque nao ha como provar que e novo', () => {
  assert.equal(orq.normalize(estado({}, { gerado_em: undefined, dados_de: undefined }), NOW).velho, true)
  assert.equal(orq.normalize(estado({}, { gerado_em: 'lixo', dados_de: 'lixo' }), NOW).velho, true)
})

test('relogio do arquivo no futuro nao gera idade negativa', () => {
  const v = orq.normalize(estado({}, { gerado_em: iso(-5), dados_de: iso(-5) }), NOW)
  assert.equal(v.idadeDadoMin, 0)
  assert.equal(v.velho, false)
})

test('a idade do cartao soma o tempo desde que o arquivo foi gerado', () => {
  const v = orq.normalize(estado({ rodando: [cartao({ idade_min: 30 })] }, { gerado_em: iso(4), dados_de: iso(4) }), NOW)
  assert.equal(v.rodando[0].idadeMin, 34)
})

test('idade do cartao ausente ou invalida fica nula, sem quebrar', () => {
  const v = orq.normalize(estado({ rodando: [cartao({ idade_min: undefined }), cartao({ idade_min: 'x' }), cartao({ idade_min: -3 })] }), NOW)
  assert.equal(v.rodando[0].idadeMin, null)
  assert.equal(v.rodando[1].idadeMin, null)
  assert.equal(v.rodando[2].idadeMin, null)
  assert.equal(v.rodando[0].idadeTexto, '')
  assert.equal(v.rodando[0].nivel, 'ok')
})

test('campos faltando no cartao ganham valor padrao legivel', () => {
  const v = orq.normalize(estado({ esperando_voce: [{}] }), NOW)
  const c = v.esperando[0]
  assert.equal(c.titulo, '(sem título)')
  assert.equal(c.plataforma, '')
  assert.equal(c.link, null)
  assert.equal(c.atencao, false)
})

test('item que nao e objeto e ignorado', () => {
  const v = orq.normalize(estado({ rodando: [null, 'texto', 7, cartao({ titulo: 'ok' })] }), NOW)
  assert.equal(v.contagens.rodando, 1)
  assert.equal(v.rodando[0].titulo, 'ok')
})

test('coluna ausente ou com itens fora de lista vira vazia', () => {
  const raw = estado()
  raw.colunas = [{ id: 'rodando', itens: 'x' }, { id: 'desconhecida', itens: [cartao()] }]
  const v = orq.normalize(raw, NOW)
  assert.deepEqual(v.contagens, { esperando: 0, rodando: 0, parado: 0, feito: 0 })
})

test('sem a lista de colunas o arquivo nao serve', () => {
  const raw = estado()
  delete raw.colunas
  assert.equal(orq.normalize(raw, NOW), null)
  assert.equal(orq.normalize({ colunas: 'x' }, NOW), null)
  assert.equal(orq.normalize(null, NOW), null)
  assert.equal(orq.normalize([], NOW), null)
  assert.equal(orq.normalize('texto', NOW), null)
})

test('texto muito longo e cortado e caractere de controle some', () => {
  const v = orq.normalize(estado({ rodando: [cartao({ titulo: 'a'.repeat(500) + '\u0000\u0007' })] }), NOW)
  assert.ok(v.rodando[0].titulo.length <= 160)
  assert.ok(!/[\u0000-\u001f]/.test(v.rodando[0].titulo))
})

test('lista enorme e limitada, mas a contagem diz o total verdadeiro', () => {
  const muitos = Array.from({ length: 200 }, (_, i) => cartao({ titulo: 't' + i }))
  const v = orq.normalize(estado({ rodando: muitos }), NOW)
  assert.equal(v.contagens.rodando, 200)
  assert.equal(v.rodando.length, orq.MAX_ITENS)
})

// ---------------------------------------------------------------- links

test('so link https valido sobrevive', () => {
  const ok = ['https://x.ts.net/a', 'https://exemplo.com/caminho?x=1#y']
  const ruins = ['http://x/a', 'javascript:alert(1)', 'data:text/html,x', '//x/a', '', null, undefined, 42,
    'https://u:p@x/a', 'https://', 'https:// x/a', ' https://x/a', 'HTTPS://x/a', 'ftp://x/a', 'file:///c:/x']
  for (const l of ok) assert.equal(orq.safeLink(l), l, l)
  for (const l of ruins) assert.equal(orq.safeLink(l), null, String(l))
})

test('link ruim no cartao vira nulo; so a coluna Esperando voce guarda link', () => {
  const v = orq.normalize(estado({
    esperando_voce: [cartao({ link: 'http://x/a' }), cartao({ link: 'https://x/b' })],
    rodando: [cartao({ link: 'https://x/c' })]
  }), NOW)
  assert.equal(v.esperando[0].link, null)
  assert.equal(v.esperando[1].link, 'https://x/b')
  assert.equal(v.rodando[0].link, undefined)
})

// ---------------------------------------------------------------- cor e texto da idade

test('nivel da idade: ambar acima de 2 h, vermelho acima de 12 h', () => {
  assert.equal(orq.ageLevel(0), 'ok')
  assert.equal(orq.ageLevel(120), 'ok')
  assert.equal(orq.ageLevel(121), 'warn')
  assert.equal(orq.ageLevel(720), 'warn')
  assert.equal(orq.ageLevel(721), 'crit')
  assert.equal(orq.ageLevel(null), 'ok')
})

test('texto da idade em minutos, horas e dias', () => {
  assert.equal(orq.formatAge(0), 'agora')
  assert.equal(orq.formatAge(7), 'há 7 min')
  assert.equal(orq.formatAge(59), 'há 59 min')
  assert.equal(orq.formatAge(60), 'há 1 h')
  assert.equal(orq.formatAge(190), 'há 3 h')
  assert.equal(orq.formatAge(24 * 60), 'há 1 d')
  assert.equal(orq.formatAge(3 * 24 * 60 + 100), 'há 3 d')
  assert.equal(orq.formatAge(null), '')
})

test('o cartao esperando voce traz nivel e texto prontos', () => {
  const v = orq.normalize(estado({ esperando_voce: [cartao({ idade_min: 180 }), cartao({ idade_min: 800 })] }, { gerado_em: iso(0), dados_de: iso(0) }), NOW)
  assert.equal(v.esperando[0].nivel, 'warn')
  assert.equal(v.esperando[0].idadeTexto, 'há 3 h')
  assert.equal(v.esperando[1].nivel, 'crit')
})

// ---------------------------------------------------------------- tokens

test('tokens ausente vira sem dado', () => {
  assert.deepEqual(orq.normalize(estado({}, { tokens: null }), NOW).tokens, { situacao: 'sem_dado', alertas: 0, titulosAlerta: [], geradoEm: null })
  assert.equal(orq.normalize(estado({}, { tokens: 'x' }), NOW).tokens.situacao, 'sem_dado')
  assert.equal(orq.normalize(estado({}, { tokens: { itens: 'x' } }), NOW).tokens.situacao, 'sem_dado')
})

test('tokens com todos os itens ok vira ok', () => {
  const t = { gerado_em: '2026-12-07T12:00:00+00:00', alertas: 0, itens: [{ titulo: 'A', situacao: 'ok', resumo: 'ok' }, { titulo: 'B', situacao: 'ok', resumo: 'ok' }] }
  const r = orq.normalize(estado({}, { tokens: t }), NOW).tokens
  assert.equal(r.situacao, 'ok')
  assert.equal(r.geradoEm, Date.parse('2026-12-07T12:00:00+00:00'))
})

test('tokens com algum alerta vira alerta e lista os titulos', () => {
  const t = { itens: [{ titulo: 'A', situacao: 'ok' }, { titulo: 'Regras', situacao: 'alerta' }, { titulo: 'MCP', situacao: 'alerta' }] }
  const r = orq.normalize(estado({}, { tokens: t }), NOW).tokens
  assert.equal(r.situacao, 'alerta')
  assert.equal(r.alertas, 2)
  assert.deepEqual(r.titulosAlerta, ['Regras', 'MCP'])
})

test('tokens: o numero de alertas vem dos itens, nao do campo avisado', () => {
  const t = { alertas: 9, itens: [{ titulo: 'A', situacao: 'ok' }] }
  assert.equal(orq.normalize(estado({}, { tokens: t }), NOW).tokens.alertas, 0)
})

test('tokens: so itens sem dado, lista vazia ou situacao estranha viram sem dado', () => {
  assert.equal(orq.normalize(estado({}, { tokens: { itens: [] } }), NOW).tokens.situacao, 'sem_dado')
  assert.equal(orq.normalize(estado({}, { tokens: { itens: [{ titulo: 'A', situacao: 'sem_dado' }] } }), NOW).tokens.situacao, 'sem_dado')
  assert.equal(orq.normalize(estado({}, { tokens: { itens: [{ titulo: 'A', situacao: 'banana' }] } }), NOW).tokens.situacao, 'sem_dado')
})

// ---------------------------------------------------------------- leitura de arquivo

function pastaTemp () {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'orq-test-'))
}

test('arquivo ausente', () => {
  const dir = pastaTemp()
  try {
    const r = orq.readFile(path.join(dir, 'nao-existe.json'), NOW)
    assert.equal(r.status, 'ausente')
    assert.equal(r.view, null)
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})

test('JSON quebrado', () => {
  const dir = pastaTemp()
  try {
    const f = path.join(dir, 'a.json')
    fs.writeFileSync(f, '{"colunas": [')
    const r = orq.readFile(f, NOW)
    assert.equal(r.status, 'quebrado')
    assert.equal(r.view, null)
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})

test('JSON valido mas fora do formato conta como quebrado', () => {
  const dir = pastaTemp()
  try {
    const f = path.join(dir, 'a.json')
    fs.writeFileSync(f, '{"qualquer": 1}')
    assert.equal(orq.readFile(f, NOW).status, 'quebrado')
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})

test('arquivo bom, com marca BOM do Windows, e lido', () => {
  const dir = pastaTemp()
  try {
    const f = path.join(dir, 'a.json')
    fs.writeFileSync(f, '\uFEFF' + JSON.stringify(estado({ rodando: [cartao()] })))
    const r = orq.readFile(f, NOW)
    assert.equal(r.status, 'ok')
    assert.equal(r.view.contagens.rodando, 1)
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})

test('arquivo gigante e recusado sem ser lido inteiro', () => {
  const dir = pastaTemp()
  try {
    const f = path.join(dir, 'a.json')
    fs.writeFileSync(f, ' '.repeat(orq.MAX_BYTES + 1))
    assert.equal(orq.readFile(f, NOW).status, 'quebrado')
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})

test('pasta no lugar do arquivo nao derruba', () => {
  const dir = pastaTemp()
  try {
    assert.equal(orq.readFile(dir, NOW).status, 'quebrado')
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})

test('readJson devolve o cru para o main normalizar de novo a cada segundo', () => {
  const dir = pastaTemp()
  try {
    const f = path.join(dir, 'a.json')
    fs.writeFileSync(f, JSON.stringify(estado({ rodando: [cartao()] })))
    const r = orq.readJson(f)
    assert.equal(r.status, 'ok')
    assert.equal(orq.normalize(r.raw, NOW).contagens.rodando, 1)
    assert.equal(orq.readJson(path.join(dir, 'x.json')).status, 'ausente')
    fs.writeFileSync(f, '[]')
    assert.deepEqual(orq.readJson(f), { status: 'quebrado', raw: null })
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})

// ---------------------------------------------------------------- botao Abrir

test('botao Abrir so abre link https que esta na lista atual de Esperando voce', () => {
  const v = orq.normalize(estado({
    esperando_voce: [cartao({ link: 'https://x.ts.net/a' })],
    rodando: [cartao({ link: 'https://x.ts.net/rodando' })]
  }), NOW)
  assert.equal(orq.allowedLink('https://x.ts.net/a', v), 'https://x.ts.net/a')
  assert.equal(orq.allowedLink('https://x.ts.net/rodando', v), null) // nao esta em Esperando voce
  assert.equal(orq.allowedLink('https://outro.com/a', v), null)       // nao veio do arquivo
  assert.equal(orq.allowedLink('http://x.ts.net/a', v), null)
  assert.equal(orq.allowedLink('javascript:alert(1)', v), null)
  assert.equal(orq.allowedLink(undefined, v), null)
  assert.equal(orq.allowedLink('https://x.ts.net/a', null), null)
})

// ---------------------------------------------------------------- aviso de aumento

test('aviso so quando o numero sobe, nunca na primeira leitura', () => {
  assert.equal(orq.shouldNotify(null, 3, true), false) // primeira leitura
  assert.equal(orq.shouldNotify(0, 1, true), true)
  assert.equal(orq.shouldNotify(1, 4, true), true)
  assert.equal(orq.shouldNotify(2, 2, true), false)
  assert.equal(orq.shouldNotify(3, 1, true), false)
  assert.equal(orq.shouldNotify(0, 0, true), false)
})

test('aviso desligado nunca dispara', () => {
  assert.equal(orq.shouldNotify(0, 5, false), false)
})

test('aviso ignora valor invalido', () => {
  assert.equal(orq.shouldNotify(1, null, true), false)
  assert.equal(orq.shouldNotify(undefined, 2, true), false)
  assert.equal(orq.shouldNotify(1, NaN, true), false)
})

test('texto do aviso: singular e plural', () => {
  assert.equal(orq.notificationText(1), '1 esperando você')
  assert.equal(orq.notificationText(4), '4 esperando você')
})

// ---------------------------------------------------------------- avatares por plataforma

test('plataformas: contagem por plataforma sobre TODOS os itens, nao so os 50 primeiros', () => {
  const muitos = Array.from({ length: 70 }, () => cartao({ plataforma: 'Codex', agente: 'Codex' }))
  const v = orq.normalize(estado({ rodando: muitos, esperando_voce: [cartao({ plataforma: 'Claude Code', idade_min: 10 })] }), NOW)
  const codex = v.plataformas.find(p => p.nome === 'Codex')
  assert.equal(codex.rodando, 70)
  assert.equal(v.plataformas.find(p => p.nome === 'Claude Code').esperando, 1)
})

test('plataformas: feito hoje nao cria avatar', () => {
  const v = orq.normalize(estado({ feito_hoje: [cartao({ plataforma: 'GrokBot' })] }), NOW)
  assert.deepEqual(v.plataformas, [])
})

test('plataformas: anel vermelho acima de 12 h esperando, ambar se esperando, sem anel se so rodando', () => {
  const v = orq.normalize(estado({
    esperando_voce: [cartao({ plataforma: 'A', idade_min: 800 }), cartao({ plataforma: 'B', idade_min: 30 })],
    rodando: [cartao({ plataforma: 'C' })]
  }, { gerado_em: iso(0), dados_de: iso(0) }), NOW)
  const por = Object.fromEntries(v.plataformas.map(p => [p.nome, p.nivel]))
  assert.deepEqual(por, { A: 'crit', B: 'warn', C: 'none' })
})

test('plataformas: ordem por gravidade, depois por movimento, depois por nome', () => {
  const v = orq.normalize(estado({
    esperando_voce: [cartao({ plataforma: 'Zeta', idade_min: 10 }), cartao({ plataforma: 'Beta', idade_min: 900 })],
    rodando: [cartao({ plataforma: 'Mu' }), cartao({ plataforma: 'Mu' }), cartao({ plataforma: 'Ana' })]
  }), NOW)
  assert.deepEqual(v.plataformas.map(p => p.nome), ['Beta', 'Zeta', 'Mu', 'Ana'])
})

test('plataformas: item sem plataforma nao vira avatar', () => {
  const v = orq.normalize(estado({ rodando: [cartao({ plataforma: undefined })] }), NOW)
  assert.deepEqual(v.plataformas, [])
})

test('sigla do avatar: iniciais das palavras e dos pedacos em CamelCase', () => {
  assert.equal(orq.initials('Claude Code'), 'CC')
  assert.equal(orq.initials('Codex'), 'C')
  assert.equal(orq.initials('Grok'), 'G')
  assert.equal(orq.initials('GrokBot'), 'GB')
  assert.equal(orq.initials('MausBot Visão'), 'MV')
  assert.equal(orq.initials('MausBot pessoal'), 'MP')
  assert.equal(orq.initials(''), '?')
})

// ---------------------------------------------------------------- custo do dia

test('custo do dia soma so as leituras ok', () => {
  const uso = [
    { plataforma: 'MausBot Visão', leitura: 'ok', custo_usd: 3.5 },
    { plataforma: 'MausBot pessoal', leitura: 'ok', custo_usd: 1.25 },
    { plataforma: 'Outro', leitura: 'sem_leitura', custo_usd: null }
  ]
  assert.equal(orq.normalize(estado({}, { uso }), NOW).custoDiaUsd, 4.75)
})

test('custo do dia nulo quando nao ha leitura ok ou o campo some', () => {
  assert.equal(orq.normalize(estado({}, { uso: [] }), NOW).custoDiaUsd, null)
  assert.equal(orq.normalize(estado({}, { uso: 'x' }), NOW).custoDiaUsd, null)
  assert.equal(orq.normalize(estado({}, { uso: [{ leitura: 'ok', custo_usd: 'x' }] }), NOW).custoDiaUsd, null)
  const raw = estado(); delete raw.uso
  assert.equal(orq.normalize(raw, NOW).custoDiaUsd, null)
})
