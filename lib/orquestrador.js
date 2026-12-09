'use strict'

// Le e normaliza o app-estado.json que o orquestrador grava (so leitura, sem rede,
// sem credencial). Funcoes puras: o relogio entra por parametro e o arquivo so e
// tocado em readFile. Todo texto que sai daqui ainda vai para a tela por textContent.

const fs = require('node:fs')
const path = require('node:path')

const MAX_AGE_MIN = 10        // dado mais velho que isto e marcado como velho
const MAX_ITENS = 50          // por coluna; a contagem continua mostrando o total
const MAX_TEXTO = 160
const MAX_BYTES = 1024 * 1024 // o arquivo real tem ~7 KB; acima disso nao e o nosso arquivo
const WARN_MIN = 120          // ambar acima de 2 h
const CRIT_MIN = 720          // vermelho acima de 12 h

const COLUNAS = { esperando_voce: 'esperando', rodando: 'rodando', parado: 'parado', feito_hoje: 'feito' }
const SITUACOES = ['ok', 'alerta', 'sem_dado']

function defaultFile (env = process.env) {
  const base = env.ProgramData || 'C:\\ProgramData'
  return path.join(base, 'Igor', 'Orquestrador', 'saida', 'app-estado.json')
}

function clean (value, fallback = '') {
  if (typeof value !== 'string') return fallback
  // eslint-disable-next-line no-control-regex
  const t = value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim()
  return t ? t.slice(0, MAX_TEXTO) : fallback
}

// Mesma regra do exportador do orquestrador: so https, sem espaco e sem senha embutida.
function safeLink (link) {
  if (typeof link !== 'string' || !link.startsWith('https://') || /\s/.test(link)) return null
  let u
  try { u = new URL(link) } catch { return null }
  if (u.protocol !== 'https:' || !u.hostname || u.username || u.password) return null
  return link
}

function ageLevel (min) {
  if (typeof min !== 'number' || !Number.isFinite(min)) return 'ok'
  if (min > CRIT_MIN) return 'crit'
  if (min > WARN_MIN) return 'warn'
  return 'ok'
}

function formatAge (min) {
  if (typeof min !== 'number' || !Number.isFinite(min)) return ''
  if (min < 1) return 'agora'
  if (min < 60) return `há ${Math.floor(min)} min`
  if (min < 1440) return `há ${Math.floor(min / 60)} h`
  return `há ${Math.floor(min / 1440)} d`
}

function toMs (value) {
  if (typeof value !== 'string') return null
  const t = Date.parse(value)
  return Number.isNaN(t) ? null : t
}

function minutesBetween (fromMs, nowMs) {
  return Math.max(0, Math.floor((nowMs - fromMs) / 60_000))
}

function card (raw, extraMin, withLink) {
  const base = typeof raw.idade_min === 'number' && Number.isFinite(raw.idade_min) && raw.idade_min >= 0
    ? Math.floor(raw.idade_min)
    : null
  const idadeMin = base == null ? null : base + extraMin
  const out = {
    titulo: clean(raw.titulo, '(sem título)'),
    plataforma: clean(raw.plataforma),
    agente: clean(raw.agente),
    idadeMin,
    idadeTexto: formatAge(idadeMin),
    nivel: ageLevel(idadeMin),
    atencao: raw.atencao === true
  }
  if (withLink) out.link = safeLink(raw.link)
  return out
}

// "Claude Code" -> CC, "GrokBot" -> GB, "Codex" -> C, "MausBot Visão" -> MV
function initials (name) {
  let words = String(name || '').split(' ').filter(Boolean)
  if (words.length === 1) words = words[0].replace(/([a-z])([A-Z])/g, '$1 $2').split(' ') // um nome so: GrokBot vira Grok Bot
  if (!words.length) return '?'
  return words.map(w => w[0].toUpperCase()).join('').slice(0, 3)
}

function isObject (v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v)
}

function isEstado (raw) {
  return isObject(raw) && Array.isArray(raw.colunas)
}

function tokensOf (t) {
  const vazio = { situacao: 'sem_dado', alertas: 0, titulosAlerta: [], geradoEm: null }
  if (!isObject(t) || !Array.isArray(t.itens)) return vazio
  const itens = t.itens.filter(isObject).map(i => ({
    titulo: clean(i.titulo, '(sem título)'),
    situacao: SITUACOES.includes(i.situacao) ? i.situacao : 'sem_dado'
  }))
  const alertas = itens.filter(i => i.situacao === 'alerta')
  let situacao = 'sem_dado'
  if (alertas.length) situacao = 'alerta'
  else if (itens.some(i => i.situacao === 'ok')) situacao = 'ok'
  return { situacao, alertas: alertas.length, titulosAlerta: alertas.map(i => i.titulo), geradoEm: toMs(t.gerado_em) }
}

// Resumo por plataforma sobre TODOS os itens (a lista da tela e cortada em MAX_ITENS, a conta nao).
// Feito hoje nao conta: avatar e para quem tem trabalho aberto.
function platformStats (colunas, extraMin) {
  const map = new Map()
  const stat = nome => {
    if (!map.has(nome)) map.set(nome, { nome, sigla: initials(nome), esperando: 0, esperandoMaxMin: null, rodando: 0, parado: 0, nivel: 'none' })
    return map.get(nome)
  }
  const ids = { esperando_voce: 'esperando', rodando: 'rodando', parado: 'parado' }
  for (const col of colunas) {
    if (!isObject(col) || !Object.hasOwn(ids, col.id) || !Array.isArray(col.itens)) continue
    for (const it of col.itens.filter(isObject)) {
      const nome = clean(it.plataforma)
      if (!nome) continue
      const s = stat(nome)
      s[ids[col.id]]++
      if (col.id === 'esperando_voce' && typeof it.idade_min === 'number' && Number.isFinite(it.idade_min) && it.idade_min >= 0) {
        const m = Math.floor(it.idade_min) + extraMin
        if (s.esperandoMaxMin == null || m > s.esperandoMaxMin) s.esperandoMaxMin = m
      }
    }
  }
  const rank = { crit: 0, warn: 1, none: 2 }
  const list = [...map.values()]
  for (const s of list) s.nivel = s.esperando === 0 ? 'none' : ageLevel(s.esperandoMaxMin) === 'crit' ? 'crit' : 'warn'
  return list.sort((a, b) => rank[a.nivel] - rank[b.nivel] || (b.rodando + b.parado) - (a.rodando + a.parado) || a.nome.localeCompare(b.nome, 'pt-BR'))
}

// Soma do custo do dia das leituras boas dos MausBots; null se nenhuma leitura serve.
function costOf (uso) {
  if (!Array.isArray(uso)) return null
  const ok = uso.filter(u => isObject(u) && u.leitura === 'ok' && typeof u.custo_usd === 'number' && Number.isFinite(u.custo_usd))
  return ok.length ? Math.round(ok.reduce((s, u) => s + u.custo_usd, 0) * 100) / 100 : null
}

// null quando o objeto nao tem a forma do arquivo do orquestrador.
function normalize (raw, nowMs) {
  if (!isEstado(raw)) return null

  const geradoEm = toMs(raw.gerado_em)
  const dadosDe = toMs(raw.dados_de)
  // Vale a data mais antiga: arquivo recem gravado com coleta parada nao e dado novo.
  const datas = [geradoEm, dadosDe].filter(d => d != null)
  const maisAntiga = datas.length ? Math.min(...datas) : null
  const idadeDadoMin = maisAntiga == null ? null : minutesBetween(maisAntiga, nowMs)
  const velho = geradoEm == null || dadosDe == null || idadeDadoMin > MAX_AGE_MIN
  const extraMin = geradoEm == null ? 0 : minutesBetween(geradoEm, nowMs)

  const view = {
    geradoEm,
    idadeDadoMin,
    velho,
    contagens: { esperando: 0, rodando: 0, parado: 0, feito: 0 },
    esperando: [],
    rodando: [],
    parado: [],
    feito: [],
    tokens: tokensOf(raw.tokens),
    plataformas: platformStats(raw.colunas, extraMin),
    custoDiaUsd: costOf(raw.uso)
  }

  const vistas = new Set()
  for (const col of raw.colunas) {
    if (!isObject(col) || !Object.hasOwn(COLUNAS, col.id) || vistas.has(col.id) || !Array.isArray(col.itens)) continue
    vistas.add(col.id)
    const chave = COLUNAS[col.id]
    const itens = col.itens.filter(isObject)
    view.contagens[chave] = itens.length
    view[chave] = itens.slice(0, MAX_ITENS).map(i => card(i, extraMin, chave === 'esperando'))
  }
  return view
}

// Le o arquivo e devolve o JSON cru. status: 'ok' | 'ausente' | 'quebrado'. Nunca lanca.
// O main guarda o cru e chama normalize a cada segundo, para a idade na tela andar sozinha.
function readJson (file, fsImpl = fs) {
  let text
  try {
    const st = fsImpl.statSync(file)
    if (!st.isFile() || st.size > MAX_BYTES) return { status: 'quebrado', raw: null }
    text = fsImpl.readFileSync(file, 'utf8')
  } catch (err) {
    return { status: err && err.code === 'ENOENT' ? 'ausente' : 'quebrado', raw: null }
  }
  let raw
  try { raw = JSON.parse(text.replace(/^\uFEFF/, '')) } catch { return { status: 'quebrado', raw: null } }
  return isEstado(raw) ? { status: 'ok', raw } : { status: 'quebrado', raw: null }
}

function readFile (file, nowMs, fsImpl = fs) {
  const r = readJson(file, fsImpl)
  return { status: r.status, view: r.raw ? normalize(r.raw, nowMs) : null }
}

// Link que o botao Abrir pode abrir: https valido E presente na lista atual da coluna Esperando voce.
function allowedLink (url, view) {
  const safe = safeLink(url)
  if (!safe || !view || !Array.isArray(view.esperando)) return null
  return view.esperando.some(c => c.link === safe) ? safe : null
}

// Um aviso por aumento. prev == null e a primeira leitura: so serve de referencia.
function shouldNotify (prev, next, enabled) {
  return !!enabled && Number.isInteger(prev) && Number.isInteger(next) && next > prev
}

function notificationText (n) {
  return `${n} esperando você`
}

module.exports = {
  MAX_AGE_MIN, MAX_ITENS, MAX_BYTES,
  defaultFile, initials, safeLink, allowedLink, ageLevel, formatAge, normalize, readJson, readFile, shouldNotify, notificationText
}
