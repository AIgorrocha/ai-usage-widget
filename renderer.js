'use strict'

// A tela: Inicio (gaveta), detalhe de uma assinatura e detalhe do orquestrador.
// A logica de aneis, ritmo, cartoes e avatares fica em lib/home-model.js (testada no Node).
// Todo texto que vem de fora (API, arquivo do orquestrador) entra por textContent.

const HM = window.HomeModel
const $ = id => document.getElementById(id)
const SVG_NS = 'http://www.w3.org/2000/svg'

const SOURCE_NAME = { claude: 'Claude', codex: 'Codex', grok: 'Grok', kimi: 'Kimi' }
const STATUS_WORD = { expired: 'token expirado', offline: 'sem conexão', error: 'erro', loading: 'lendo' }
const BANNER = {
  expired: 'Credencial expirou. Abra a ferramenta uma vez para renovar; o widget volta sozinho.',
  offline: 'Sem conexão com a API. Continua tentando, com intervalo cada vez maior.',
  error: null // usa a mensagem que vier do processo principal
}
const COLOR = { ok: 'var(--ok)', warn: 'var(--warn)', crit: 'var(--crit)' }

function el (tag, cls, text) {
  const n = document.createElement(tag)
  if (cls) n.className = cls
  if (text != null) n.textContent = text
  return n
}

function svgEl (tag, attrs) {
  const n = document.createElementNS(SVG_NS, tag)
  for (const k of Object.keys(attrs || {})) n.setAttribute(k, attrs[k])
  return n
}

// ---------------------------------------------------------------- icones (traco, desenhados aqui)

const ICONS = {
  clock: [['circle', { cx: 12, cy: 12, r: 8.5 }], ['path', { d: 'M12 7.5V12l3 2' }]],
  play: [['path', { d: 'M8 5.5v13l11-6.5z' }]],
  pause: [['path', { d: 'M9 5.5v13M15 5.5v13' }]],
  check: [['path', { d: 'M5 12.5l4.5 4.5L19 7.5' }]],
  stack: [['path', { d: 'M5 7h14M5 12h14M5 17h9' }]],
  dollar: [['path', { d: 'M16 8.5c0-1.6-1.8-2.5-4-2.5s-4 .9-4 2.5 1.8 2.2 4 2.8 4 1.2 4 2.8-1.8 2.4-4 2.4-4-.9-4-2.4M12 4v16' }]],
  nodes: [['rect', { x: 4, y: 4, width: 5, height: 5, rx: 1.2 }], ['rect', { x: 15, y: 15, width: 5, height: 5, rx: 1.2 }], ['path', { d: 'M9 6.5h3.5a2 2 0 012 2V15' }]],
  trend: [['path', { d: 'M4 16l5-5 4 4 7-8M15 7h5v5' }]],
  plus: [['path', { d: 'M12 5v14M5 12h14' }]],
  back: [['path', { d: 'M14.5 5.5L8 12l6.5 6.5' }]]
}

function icon (name) {
  const svg = svgEl('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' })
  for (const [tag, attrs] of ICONS[name]) svg.appendChild(svgEl(tag, attrs))
  return svg
}

document.querySelectorAll('[data-icon]').forEach(n => n.appendChild(icon(n.dataset.icon)))
$('o-icon').appendChild(icon('nodes'))

// Simbolo simples de cada marca (sem logo de terceiros): glifo ou inicial.
function glyph (key) {
  const svg = svgEl('svg', { viewBox: '0 0 24 24', class: 'glyph', 'aria-hidden': 'true' })
  if (key === 'claude') {
    svg.style.color = 'var(--claude)'
    svg.appendChild(svgEl('path', { d: 'M12 3.5v17M3.5 12h17M6 6l12 12M18 6L6 18' }))
  } else if (key === 'codex') {
    svg.style.color = 'var(--codex)'
    svg.appendChild(svgEl('path', { d: 'M9 7l-5 5 5 5M15 7l5 5-5 5' }))
  } else {
    const t = svgEl('text', { x: 12, y: 18, 'text-anchor': 'middle', 'font-size': 17 })
    t.textContent = key === 'kimi' ? 'K' : 'G'
    svg.appendChild(t)
  }
  return svg
}

// ---------------------------------------------------------------- reconciliacao por chave

// Reaproveita os nos que ja existem (sem piscar, sem perder foco) e so cria o que e novo.
function sync (box, items, keyFn, build, update) {
  const existing = new Map([...box.children].map(n => [n.dataset.k, n]))
  const nodes = []
  items.forEach((it, i) => {
    const k = String(keyFn(it, i))
    let n = existing.get(k)
    if (n) existing.delete(k)
    else {
      n = build(it, i)
      n.dataset.k = k
      n.classList.add('anim')
      n.style.setProperty('--i', String(i))
    }
    update(n, it, i)
    nodes.push(n)
  })
  for (const n of existing.values()) n.remove()
  nodes.forEach((n, i) => { if (box.children[i] !== n) box.insertBefore(n, box.children[i] || null) })
}

// ---------------------------------------------------------------- aneis concentricos

function makeRingBox (spec, count) {
  const n = Math.max(1, count)
  const { size, stroke, gap } = spec
  const box = el('span', 'ringbox')
  box.style.width = box.style.height = size + 'px'
  const svg = svgEl('svg', { viewBox: `0 0 ${size} ${size}`, width: size, height: size, 'aria-hidden': 'true' })
  const rings = []
  for (let i = 0; i < n; i++) {
    const r = size / 2 - stroke / 2 - i * (stroke + gap)
    const len = 2 * Math.PI * r
    svg.appendChild(svgEl('circle', { class: 'rt', cx: size / 2, cy: size / 2, r, 'stroke-width': stroke }))
    const fill = svgEl('circle', { class: 'rf', cx: size / 2, cy: size / 2, r, 'stroke-width': stroke, transform: `rotate(-90 ${size / 2} ${size / 2})` })
    fill.style.strokeDasharray = String(len)
    fill.style.strokeDashoffset = String(len)
    svg.appendChild(fill)
    rings.push({ fill, r, len })
  }
  const tick = svgEl('line', { class: 'tick', visibility: 'hidden' })
  svg.appendChild(tick)
  box.appendChild(svg)
  const center = el('span', 'center')
  box.appendChild(center)
  return { box, rings, tick, center, spec, count: n }
}

// roles: de fora para dentro. sev: pinta o anel pela gravidade (assinaturas do topo).
function paintRings (rb, roles, opts = {}) {
  rb.rings.forEach((ring, i) => {
    const role = roles[i]
    const pct = role && role.pct != null ? Math.max(0, Math.min(100, role.pct)) : 0
    let cls = 'rf'
    if (role) cls += opts.single ? ' c-sub' : ' c-' + role.role
    if (role && opts.sev && (role.severity === 'warn' || role.severity === 'crit')) cls += ' sev-' + role.severity
    ring.fill.setAttribute('class', cls)
    ring.fill.style.strokeDashoffset = String(ring.len * (1 - pct / 100))
    ring.fill.style.opacity = pct > 0 ? '1' : '0' // ponta redonda com 0% viraria um ponto
  })
  // marca de "quanto da semana ja passou", no anel de fora
  const p = opts.elapsed
  if (p == null) {
    rb.tick.setAttribute('visibility', 'hidden')
  } else {
    const { size, stroke } = rb.spec
    const c = size / 2
    const r = rb.rings[0].r
    const a = (p / 100) * 2 * Math.PI - Math.PI / 2
    const at = rr => [(c + rr * Math.cos(a)).toFixed(2), (c + rr * Math.sin(a)).toFixed(2)]
    const [x1, y1] = at(r - stroke / 2 - 1.5)
    const [x2, y2] = at(r + stroke / 2 + 1.5)
    rb.tick.setAttribute('x1', x1)
    rb.tick.setAttribute('y1', y1)
    rb.tick.setAttribute('x2', x2)
    rb.tick.setAttribute('y2', y2)
    rb.tick.setAttribute('visibility', 'visible')
  }
}

// Garante que o no tem uma caixa de aneis com o numero certo de aneis; devolve ela.
function ensureRingBox (host, node, spec, count, glyphKey) {
  const want = Math.max(1, count)
  if (!node._rb || node._rb.count !== want) {
    if (node._rb) node._rb.box.remove()
    node._rb = makeRingBox(spec, want)
    if (glyphKey) node._rb.center.appendChild(glyph(glyphKey))
    host.insertBefore(node._rb.box, host.firstChild)
  }
  return node._rb
}

// ---------------------------------------------------------------- formatacao

const compactNum = new Intl.NumberFormat('pt-BR', { notation: 'compact', maximumFractionDigits: 1 })
const timeFmt = new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit' })

function pctText (pct) { return pct == null ? '—' : pct + '%' }

function fmtDataAge (min) {
  if (min == null) return null
  if (min < 60) return `${min} min`
  if (min < 1440) return `${Math.floor(min / 60)} h`
  return `${Math.floor(min / 1440)} d`
}

function resetText (role) {
  if (!role || !role.resetsAt) return role && role.when ? role.when : ''
  const d = new Date(role.resetsAt)
  return role.role === 'mes'
    ? d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })
    : d.toLocaleString('pt-BR', { weekday: 'short', hour: '2-digit', minute: '2-digit' }).replace('.', '')
}

function verdictNode (v, status) {
  const n = el('span', 'vd')
  if (status && status !== 'ok') { n.className = 'vd v-st'; n.textContent = STATUS_WORD[status] || status; return n }
  if (v) { n.className = 'vd v-' + v.cls; n.textContent = v.label }
  return n
}

function setVerdict (node, v, status) {
  if (status && status !== 'ok') { node.className = 'vd v-st'; node.textContent = STATUS_WORD[status] || status; return }
  node.className = v ? 'vd v-' + v.cls : 'vd'
  node.textContent = v ? v.label : ''
  node.title = v ? `ritmo ${v.ratio.toFixed(2)}x: ${v.elapsed.toFixed(0)}% da semana já passou` : ''
}

// ---------------------------------------------------------------- navegacao

function go (source) {
  if (document.body.classList.contains('compact')) window.claudeWidget.toggleCompact() // clicar no compacto abre a janela cheia
  window.claudeWidget.setSource(source)
}

let orqTab = 'esperando' // escolha so da tela; o main nao precisa saber
function goOrq (tab) {
  orqTab = tab || 'esperando'
  orqKey = ''
  go('orquestrador')
}

// ---------------------------------------------------------------- Inicio

function orqOf (state) {
  const o = state.orq
  return o && o.estado === 'ok' && o.view ? o.view : null
}

function renderSubs (all) {
  const box = $('subs')
  sync(box, all, s => s.key,
    s => {
      const b = el('button', 'sub')
      b.type = 'button'
      b.dataset.go = s.key
      b.appendChild(el('span', 'pc'))
      return b
    },
    (b, s) => {
      const roles = HM.ringRoles(s)
      const main = roles[0]
      const rb = ensureRingBox(b, b, { size: 40, stroke: 3, gap: 0 }, 1, s.key)
      paintRings(rb, main ? [main] : [], { single: true, sev: true })
      const pc = b.querySelector('.pc')
      pc.textContent = pctText(main ? main.pct : null)
      pc.className = 'pc' + (main && main.severity !== 'ok' ? ' ' + main.severity : '')
      const word = main ? `${main.pct == null ? 'sem leitura' : main.pct + '% ' + (main.role === 'mes' ? 'do mês' : 'da semana')}` : 'sem leitura'
      b.setAttribute('aria-label', `${SOURCE_NAME[s.key]}: ${word}. Abrir detalhe`)
      b.title = `${SOURCE_NAME[s.key]}: ${word}`
    })
}

function renderAvatars (orqView) {
  const box = $('avatars')
  const list = orqView ? HM.avatarList(orqView.plataformas, 5) : { shown: [], rest: 0 }
  const items = list.shown.map(p => ({ ...p, kind: 'p' }))
  if (list.rest) items.push({ kind: 'more', nome: '+' + list.rest, rest: list.rest })
  sync(box, items, p => p.kind === 'more' ? 'more' : 'p|' + p.nome,
    p => {
      const b = el('button', 'av')
      b.type = 'button'
      b.dataset.goorq = 'esperando'
      const face = el('span', 'face')
      face.appendChild(el('span', 'sg'))
      b.appendChild(face)
      b.appendChild(el('span', 'nm'))
      return b
    },
    (b, p) => {
      b.querySelector('.nm').textContent = p.kind === 'more' ? 'mais' : HM.avatarName(p.nome)
      b.querySelector('.sg').textContent = p.kind === 'more' ? p.nome : p.sigla
      b.className = 'av anim' + (p.kind === 'more' ? ' more' : p.nivel === 'crit' ? ' crit' : p.nivel === 'warn' ? ' warn' : '')
      let cnt = b.querySelector('.cnt')
      if (p.kind !== 'more' && p.esperando > 0) {
        if (!cnt) { cnt = el('span', 'cnt'); b.querySelector('.face').appendChild(cnt) }
        cnt.textContent = String(p.esperando)
      } else if (cnt) cnt.remove()
      let label
      if (p.kind === 'more') label = `Mais ${p.rest} plataformas no orquestrador`
      else {
        label = p.nome
        if (p.esperando) label += `: ${p.esperando} esperando você` + (p.nivel === 'crit' ? ', alguma há mais de 12 horas' : '')
        else label += `: ${p.rodando} rodando`
      }
      b.setAttribute('aria-label', label)
      b.title = label
    })
}

function setLegend (box, roles) {
  sync(box, roles, r => r.role,
    r => {
      const s = el('span')
      s.appendChild(el('i', 'ld c-' + r.role))
      s.appendChild(el('b', 'lp'))
      s.appendChild(el('span', 'lw'))
      return s
    },
    (s, r) => {
      s.querySelector('.lp').textContent = pctText(r.pct)
      s.querySelector('.lw').textContent = r.label
    })
}

function renderHero (all) {
  const box = $('hero-row')
  const claude = all.find(s => s.key === 'claude')
  const smalls = all.filter(s => s.key !== 'claude')
  const items = []
  const left = smalls.slice(0, Math.ceil(smalls.length / 2))
  const right = smalls.slice(left.length)
  left.forEach(s => items.push({ kind: 'small', src: s }))
  if (claude) items.push({ kind: 'hero', src: claude })
  right.forEach(s => items.push({ kind: 'small', src: s }))

  sync(box, items, it => it.kind + '|' + it.src.key,
    it => {
      const hero = it.kind === 'hero'
      const b = el('button', hero ? 'herobtn' : 'setbtn')
      b.type = 'button'
      b.dataset.go = it.src.key
      b.appendChild(el('span', 'nm', SOURCE_NAME[it.src.key]))
      if (hero) b.appendChild(el('span', 'plan'))
      b.appendChild(el('span', 'vd'))
      if (hero) b.appendChild(el('span', 'herolegend'))
      return b
    },
    (b, it) => {
      const hero = it.kind === 'hero'
      const s = it.src
      const roles = HM.ringRoles(s)
      const spec = hero ? { size: 100, stroke: 8, gap: 3 } : { size: 56, stroke: 5, gap: 2 }
      const rb = ensureRingBox(b, b, spec, roles.length, s.key)
      const v = HM.verdict(roles, Date.now())
      paintRings(rb, roles, { elapsed: v && hero ? v.elapsed : null })
      setVerdict(b.querySelector('.vd'), v, s.status)
      if (hero) {
        b.querySelector('.plan').textContent = s.plan || ''
        setLegend(b.querySelector('.herolegend'), roles)
      }
      const words = roles.map(r => `${r.label} ${pctText(r.pct)}`).join(', ') || 'sem leitura'
      b.setAttribute('aria-label', `${SOURCE_NAME[s.key]}${s.plan ? ' ' + s.plan : ''}: ${words}${v ? ', ' + v.label : ''}. Abrir detalhe`)
    })
}

function renderIndicators (orqView) {
  const c = orqView ? orqView.contagens : null
  const tk = orqView ? orqView.tokens : null
  const money = orqView && orqView.custoDiaUsd != null
    ? 'US$ ' + orqView.custoDiaUsd.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    : '—'
  const items = [
    { k: 'esperando', ic: 'clock', lb: 'Esperando você', short: 'Esperando', vl: c ? String(c.esperando) : '—', cls: c && c.esperando > 0 ? 'hot' : '' },
    { k: 'rodando', ic: 'play', lb: 'Rodando', short: 'Rodando', vl: c ? String(c.rodando) : '—', cls: '' },
    { k: 'parado', ic: 'pause', lb: 'Parado', short: 'Parado', vl: c ? String(c.parado) : '—', cls: '' },
    { k: 'feito', ic: 'check', lb: 'Feito hoje', short: 'Feito hoje', vl: c ? String(c.feito) : '—', cls: '' },
    { k: 'tokens', ic: 'stack', lb: 'Tokens, conferência semanal', short: 'Tokens', vl: tk ? { ok: 'ok', alerta: 'alerta', sem_dado: 'sem dado' }[tk.situacao] : '—', cls: tk && tk.situacao === 'alerta' ? 'warn' : '' },
    { k: 'custo', ic: 'dollar', lb: 'Custo do dia dos MausBots', short: 'Custo hoje', vl: money, cls: '' }
  ]
  sync($('indicators'), items, i => i.k,
    i => {
      const b = el('button', 'ind')
      b.type = 'button'
      b.dataset.goorq = i.k === 'tokens' || i.k === 'custo' ? 'esperando' : i.k
      const ic = el('span', 'ic')
      ic.appendChild(icon(i.ic))
      b.appendChild(ic)
      b.appendChild(el('span', 'vl'))
      b.appendChild(el('span', 'lb', i.short))
      return b
    },
    (b, i) => {
      b.className = 'ind anim' + (i.cls ? ' ' + i.cls : '')
      b.querySelector('.vl').textContent = i.vl
      b.setAttribute('aria-label', `${i.lb}: ${i.vl}. Abrir o orquestrador`)
      b.title = `${i.lb}: ${i.vl}`
    })
}

function renderGrid (state, orqView) {
  const cards = []
  if (orqView) {
    const slots = HM.waitingSlots(orqView.esperando, orqView.contagens.esperando, 6)
    slots.items.forEach(it => cards.push({ type: 'wait', it }))
    if (slots.extra) cards.push({ type: 'more', n: slots.extra })
  }
  cards.push({ type: 'orq' })
  const reco = HM.recoSummary(state.reco)
  if (reco) cards.push({ type: 'reco', reco })

  sync($('grid'), cards, c => c.type === 'wait' ? 'w|' + c.it.titulo + '|' + (c.it.link || '') : c.type,
    c => {
      const actionable = c.type === 'orq' || c.type === 'more' || (c.type === 'wait' && c.it.link)
      const n = el(actionable ? 'button' : 'div', 'card gcard' + (c.type === 'more' ? ' mais' : ''))
      if (actionable) n.type = 'button'
      const ic = el('span', 'gicon')
      ic.appendChild(icon(c.type === 'orq' ? 'nodes' : c.type === 'reco' ? 'trend' : c.type === 'more' ? 'plus' : 'clock'))
      n.appendChild(ic)
      const t = el('span', 'gtext')
      t.appendChild(el('span', 'gtitle'))
      t.appendChild(el('span', 'gdetail'))
      n.appendChild(t)
      if (c.type === 'wait' && c.it.link) n.dataset.link = c.it.link
      if (c.type === 'orq') n.dataset.goorq = 'esperando'
      if (c.type === 'more') n.dataset.goorq = 'esperando'
      return n
    },
    (n, c) => {
      const title = n.querySelector('.gtitle')
      const detail = n.querySelector('.gdetail')
      let badge = n.querySelector('.gbadge')
      let tone = 'info'
      let text = ''
      let badgeText = null
      if (c.type === 'wait') {
        title.textContent = c.it.titulo
        const d = HM.waitingDetail(c.it)
        text = d.text
        tone = d.tone
        n.setAttribute('aria-label', `${c.it.link ? 'Abrir: ' : ''}${c.it.titulo}. ${d.text}`)
      } else if (c.type === 'more') {
        title.textContent = `+${c.n} esperando`
        text = 'ver a lista completa'
        n.setAttribute('aria-label', `Mais ${c.n} esperando você. Ver a lista completa`)
      } else if (c.type === 'orq') {
        title.textContent = 'Orquestrador'
        if (!orqView) { text = state.orq && state.orq.estado === 'carregando' ? 'lendo o quadro' : 'sem dados'; tone = 'warn' }
        else if (orqView.velho) { text = `dado velho, de há ${fmtDataAge(orqView.idadeDadoMin) || 'data desconhecida'}`; tone = 'warn' } else {
          const age = fmtDataAge(orqView.idadeDadoMin)
          text = `${orqView.contagens.rodando} rodando · dado de há ${age === '0 min' || age == null ? 'instantes' : age}`
        }
        n.setAttribute('aria-label', `Orquestrador: ${text}. Abrir detalhe`)
      } else {
        title.textContent = 'Recomendação'
        text = c.reco.line
        tone = c.reco.worst === 'bad' || c.reco.worst === 'low' ? 'warn' : 'info'
        if (c.reco.count > 0) badgeText = String(c.reco.count)
        n.title = c.reco.line
      }
      detail.textContent = text
      detail.className = 'gdetail ' + tone
      if (badgeText) {
        if (!badge) { badge = el('span', 'gbadge'); n.appendChild(badge) }
        badge.textContent = badgeText
      } else if (badge) badge.remove()
    })
}

function renderHome (state) {
  const all = state.all || []
  const orqView = orqOf(state)
  renderSubs(all)
  renderAvatars(orqView)
  renderHero(all)
  renderIndicators(orqView)
  renderGrid(state, orqView)
}

// ---------------------------------------------------------------- detalhe de uma assinatura

let weeklyKey = ''
function renderWeekly (box, pcts) {
  const key = JSON.stringify(pcts)
  if (key === weeklyKey) return
  weeklyKey = key
  box.textContent = ''
  if (!pcts || pcts.length < 2) return
  const wrap = el('div', 'weekly')
  const bars = el('div', 'bars')
  for (const p of pcts) {
    const i = el('i')
    i.style.height = Math.max(3, Math.round(34 * Math.min(100, p) / 100)) + 'px'
    i.title = p + '%'
    bars.appendChild(i)
  }
  wrap.appendChild(bars)
  wrap.appendChild(el('span', 'wl', 'últimas semanas'))
  box.appendChild(wrap)
}

function renderBanner (status, message, clickable) {
  const box = $('banner')
  const text = status === 'error' || clickable ? message : BANNER[status]
  box.classList.toggle('act', !!clickable)
  if (!text) { box.classList.remove('on'); return }
  box.classList.add('on')
  $('banner-text').textContent = text
  $('banner-dot').style.background = status === 'error' ? COLOR.crit : COLOR.warn
}

function renderSource (state) {
  const key = state.source
  const src = (state.all || []).find(s => s.key === key)
  const roles = src ? HM.ringRoles(src) : []
  const v = HM.verdict(roles, Date.now())
  const main = roles[0]

  // anel + nome do plano + linha
  const ringHost = $('d-ring')
  const holder = ringHost._node || (ringHost._node = {})
  const rb = ensureRingBox(ringHost, holder, { size: 56, stroke: 5, gap: 2 }, roles.length, key)
  paintRings(rb, roles, { elapsed: v ? v.elapsed : null })
  $('d-name').textContent = (src && src.plan) || SOURCE_NAME[key] || ''
  const line = $('d-line')
  line.textContent = ''
  const pctWord = main ? `${pctText(main.pct)} ${main.role === 'mes' ? 'do mês' : 'da semana'}` : 'sem leitura'
  line.appendChild(document.createTextNode(`${SOURCE_NAME[key]} · ${pctWord}` + (main && resetText(main) ? ` · reinicia ${resetText(main)}` : '')))
  const vd = verdictNode(v, src && src.status)
  if (vd.textContent) line.appendChild(vd)

  // tokens por modelo so existem para o Claude
  const isClaude = key === 'claude'
  $('tokens-range').hidden = !isClaude
  $('d-tokens').hidden = !isClaude
  for (const b of $('tokens-range').children) b.setAttribute('aria-pressed', String(Number(b.dataset.days) === state.tokenDays))

  // tres numeros grandes
  const tk = state.tokens
  const nums = isClaude
    ? [
        { n: pctText(main ? main.pct : null), l: main && main.role === 'mes' ? 'do mês' : 'da semana' },
        { n: tk ? compactNum.format(tk.totalOutput) : '…', l: 'tokens de saída' },
        { n: tk ? compactNum.format(tk.models.reduce((s, m) => s + m.calls, 0)) : '…', l: 'respostas' }
      ]
    : roles.map(r => ({ n: pctText(r.pct), l: r.label }))
  const numsBox = $('d-nums')
  const numsKey = JSON.stringify(nums)
  if (numsBox._k !== numsKey) {
    numsBox._k = numsKey
    numsBox.textContent = ''
    for (const x of nums) {
      const b = el('div', 'bignum')
      b.appendChild(el('span', 'n', x.n))
      b.appendChild(el('span', 'l', x.l))
      numsBox.appendChild(b)
    }
    weeklyKey = ''
  }
  let wk = numsBox.querySelector('.weekly-host')
  if (!wk) { wk = el('div', 'weekly-host'); wk.style.marginLeft = 'auto'; numsBox.appendChild(wk) }
  renderWeekly(wk, state.weekly)

  // janelas de uso
  const head = { k: '_head' }
  sync($('d-wins'), [head, ...roles], r => r.k || r.role,
    r => {
      const row = el('div', r.k ? 'tr head' : 'tr')
      if (r.k) {
        row.appendChild(el('span', null, 'Janela'))
        row.appendChild(el('span', null, 'Reinicia'))
        row.appendChild(el('span', 'num', 'Uso'))
      } else {
        const nm = el('span', 'nm')
        nm.appendChild(el('i', 'ld c-' + r.role))
        nm.appendChild(el('span', 't'))
        row.appendChild(nm)
        row.appendChild(el('span', 'when'))
        row.appendChild(el('span', 'num'))
        const line = el('i', 'line')
        line.classList.add('c-bar-' + r.role)
        row.appendChild(line)
      }
      return row
    },
    (row, r) => {
      if (r.k) return
      row.querySelector('.t').textContent = r.name
      row.querySelector('.when').textContent = (r.role === '5h' ? (r.countdown ? (/^[0-9]/.test(r.countdown) ? 'em ' + r.countdown : r.countdown) : r.when) : resetText(r)) || '—'
      const num = row.querySelector('.num')
      num.textContent = pctText(r.pct)
      num.className = 'num' + (r.severity === 'warn' || r.severity === 'crit' ? ' sev-' + r.severity : '')
      const line = row.querySelector('.line')
      line.style.width = '100%'
      line.style.transform = `scaleX(${(r.pct || 0) / 100})`
      line.style.background = `var(--r${r.role === 'semana' ? 1 : r.role === '5h' ? 2 : 3})`
    })

  // creditos extras (so quando a API devolve)
  const spend = state.vm && isClaude ? state.vm.spend : null
  $('d-spend').hidden = !spend
  if (spend) {
    const money = $('d-spend-money')
    money.textContent = String(spend.used)
    if (spend.limit) money.appendChild(el('span', null, ` / ${spend.limit}`))
    const bar = $('d-spend-bar')
    bar.style.transform = `scaleX(${(spend.pct || 0) / 100})`
    bar.style.background = spend.severity === 'ok' ? 'var(--accent)' : COLOR[spend.severity]
  }

  if (isClaude) renderModels(state.tokens, state.tokensBusy)

  // aviso de credencial (e do site do Kimi)
  const webPrompt = key === 'kimi' && (state.kimiWeb === 'missing' || state.kimiWeb === 'expired')
    ? (state.kimiWeb === 'expired'
      ? 'O login do site expirou. Clique para entrar de novo.'
      : 'A cota mensal do site não entra no Kimi Code. Clique para entrar na conta.')
    : null
  if (webPrompt && state.status === 'ok') renderBanner('warn', webPrompt, true)
  else renderBanner(state.status, state.message)
}

// Nome cru da API vira algo legivel: claude-opus-4-8 -> Opus 4.8
function prettyModel (id) {
  const m = /^claude-([a-z]+)-(\d+)(?:-(\d+))?/.exec(id)
  if (!m) return id
  const family = m[1][0].toUpperCase() + m[1].slice(1)
  return `${family} ${m[2]}${m[3] ? '.' + m[3] : ''}`
}

const MODEL_DOT = ['var(--r1)', 'var(--r2)', 'var(--r3)', 'var(--warn)']

function renderModels (tokens, busy) {
  $('tokens-spinner').hidden = !busy
  const box = $('d-models')
  const note = $('d-tnote')
  if (!tokens || !tokens.models.length) {
    box.textContent = ''
    box._k = ''
    box.appendChild(el('div', 'tokens-empty', !tokens ? 'Lendo o histórico desta máquina…' : `Nenhuma conversa nos últimos ${tokens.days} dias.`))
    note.textContent = ''
    return
  }
  box.querySelectorAll('.tokens-empty').forEach(n => n.remove())
  const top = tokens.models[0].output || 1
  const rows = [{ k: '_head' }, ...tokens.models]
  sync(box, rows, m => m.k || m.model,
    m => {
      const row = el('div', m.k ? 'tr head' : 'tr')
      if (m.k) {
        for (const [i, h] of ['Modelo', 'Respostas', 'Entrada', 'Saída', 'Cache leitura', 'Cache escrita'].entries()) row.appendChild(el('span', i ? 'num' : null, h))
      } else {
        const nm = el('span', 'nm')
        nm.appendChild(el('i', 'ld'))
        nm.appendChild(el('span', 't'))
        row.appendChild(nm)
        for (let i = 0; i < 5; i++) row.appendChild(el('span', 'num'))
        const line = el('i', 'line')
        line.style.width = '100%'
        row.appendChild(line)
      }
      return row
    },
    (row, m, i) => {
      if (m.k) return
      row.classList.toggle('alien', !m.isClaude)
      const dot = row.querySelector('.ld')
      dot.style.background = m.isClaude ? MODEL_DOT[(i - 1) % MODEL_DOT.length] : 'var(--t3)'
      const t = row.querySelector('.t')
      t.textContent = prettyModel(m.model)
      t.title = m.model
      const nums = row.querySelectorAll('.num')
      const vals = [m.calls, m.input, m.output, m.cacheRead, m.cacheWrite]
      vals.forEach((v, j) => { nums[j].textContent = compactNum.format(v || 0) })
      const line = row.querySelector('.line')
      line.style.transform = `scaleX(${Math.max(0.012, (m.output || 0) / top)})`
      line.style.background = dot.style.background
    })
  const alien = tokens.models.filter(m => !m.isClaude).length
  note.textContent = (alien
    ? 'Linhas em cinza são modelos de outros provedores: passaram pelo Claude Code, mas não consomem a cota da conta. '
    : '') + 'Lido dos registros locais desta máquina, não da conta inteira.'
}

$('tokens-range').addEventListener('click', e => {
  const b = e.target.closest('button')
  if (b) window.claudeWidget.setTokenDays(Number(b.dataset.days))
})

// ---------------------------------------------------------------- detalhe do orquestrador

let orqKey = ''

function renderOrqRows (items, tab) {
  const ul = $('orq-list')
  const struct = JSON.stringify([tab, items.map(i => [i.titulo, i.plataforma, i.agente, i.link || null, i.atencao])])
  if (orqKey !== struct) {
    orqKey = struct
    const focusKey = document.activeElement && ul.contains(document.activeElement) ? document.activeElement.dataset.fk : null
    ul.textContent = ''
    if (!items.length) ul.appendChild(el('li', 'oempty', tab === 'esperando' ? 'Nada esperando você agora.' : 'Nada nesta lista.'))
    items.forEach((it, i) => {
      const li = el('li', 'orow anim')
      li.style.setProperty('--i', String(Math.min(i, 8)))
      const tt = el('span', 'tt', it.titulo)
      tt.title = it.titulo
      li.appendChild(tt)
      const pl = [it.plataforma, it.agente && it.agente !== it.plataforma ? it.agente : ''].filter(Boolean).join(' · ')
      li.appendChild(el('span', 'pl', pl))
      li.appendChild(el('span', 'ag'))
      const ac = el('span', 'ac')
      if (tab === 'esperando' && it.link) {
        const b = el('button', 'obtn', 'Abrir')
        b.type = 'button'
        b.dataset.fk = 'open-' + i
        b.dataset.link = it.link
        b.setAttribute('aria-label', 'Abrir: ' + it.titulo)
        ac.appendChild(b)
      } else if (tab !== 'esperando' && it.atencao) {
        ac.appendChild(el('span', 'ag warn', 'atenção'))
      }
      li.appendChild(ac)
      ul.appendChild(li)
    })
    if (focusKey) {
      const again = [...ul.querySelectorAll('[data-fk]')].find(n => n.dataset.fk === focusKey)
      if (again) again.focus()
    }
  }
  ul.querySelectorAll('.orow').forEach((li, i) => {
    const it = items[i]
    const ag = li.querySelector('.ag')
    ag.textContent = it.idadeTexto || ''
    ag.className = 'ag' + (tab === 'esperando' && it.nivel !== 'ok' ? ' ' + it.nivel : '')
    ag.title = it.idadeMin == null ? '' : `há ${it.idadeMin} min`
  })
}

function renderOrqTokens (t) {
  const badge = $('tk-badge')
  const label = { ok: 'ok', alerta: 'alerta', sem_dado: 'sem dado' }[t.situacao] || 'sem dado'
  badge.className = 'badge ' + (t.situacao in { ok: 1, alerta: 1 } ? t.situacao : 'sem_dado')
  badge.textContent = label === 'alerta' && t.alertas > 1 ? `alerta · ${t.alertas}` : label
  $('tk-when').textContent = t.geradoEm
    ? 'conferido em ' + new Date(t.geradoEm).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })
    : ''
  const info = $('tk-info')
  info.hidden = !(t.situacao === 'alerta' && t.titulosAlerta.length)
  info.textContent = t.titulosAlerta.join(' · ')
}

let lastOrq = null
function renderOrq (orq) {
  lastOrq = orq
  const has = orq && orq.estado === 'ok' && orq.view
  $('orq-body').hidden = !has
  $('orq-empty').hidden = !!has
  $('orq-notify').setAttribute('aria-checked', String(!!(orq && orq.notify)))
  for (const b of $('orq-seg').children) {
    b.setAttribute('aria-pressed', String(b.dataset.tab === orqTab))
    b.querySelector('.cnt').textContent = has ? String(orq.view.contagens[b.dataset.tab]) : ''
  }

  if (!has) {
    const carregando = orq && orq.estado === 'carregando'
    $('orq-empty').querySelector('b').textContent = carregando ? 'Lendo o quadro…' : 'Orquestrador sem dados'
    $('orq-empty-why').textContent = carregando
      ? ''
      : orq && orq.motivo === 'quebrado'
        ? 'O arquivo do quadro existe, mas não consegui ler. Tento de novo em 30 segundos.'
        : 'Não achei o arquivo do quadro. Se o orquestrador estiver rodando, ele aparece aqui sozinho.'
    $('orq-note').hidden = true
    $('o-line').textContent = 'sem dados'
    return
  }

  const v = orq.view
  const age = fmtDataAge(v.idadeDadoMin)
  $('o-line').textContent = `${v.contagens.esperando} esperando você · dado de há ${age == null || age === '0 min' ? 'instantes' : age}`
  const note = $('orq-note')
  note.hidden = !v.velho
  if (v.velho) {
    $('orq-note-text').textContent = age
      ? `Dado de há ${age}. O orquestrador pode estar parado; os números abaixo podem não valer mais.`
      : 'Não consegui confirmar a data do dado. O orquestrador pode estar parado.'
  }
  renderOrqRows(v[orqTab], orqTab)
  renderOrqTokens(v.tokens)
}

$('orq-seg').addEventListener('click', e => {
  const b = e.target.closest('button')
  if (!b) return
  orqTab = b.dataset.tab
  orqKey = ''
  if (lastOrq) renderOrq(lastOrq)
  window.claudeWidget.reportHeight(naturalHeight())
})

$('orq-list').addEventListener('click', e => {
  const b = e.target.closest('.obtn')
  if (b && b.dataset.link) window.claudeWidget.orqOpen(b.dataset.link) // o main valida de novo
})

$('orq-notify').addEventListener('click', () => {
  window.claudeWidget.setOrqNotify($('orq-notify').getAttribute('aria-checked') !== 'true')
})

// ---------------------------------------------------------------- tela

// Altura que a tela quer ter, mesmo que a janela esteja menor e o miolo esteja rolando.
function naturalHeight () {
  const widget = document.querySelector('.widget')
  const content = $('content')
  return widget.offsetHeight - content.clientHeight + content.scrollHeight
}

$('banner').addEventListener('click', () => {
  if ($('banner').classList.contains('act')) window.claudeWidget.kimiWebLogin()
})

document.addEventListener('click', e => {
  const link = e.target.closest('[data-link]:not(.obtn)')
  if (link) { window.claudeWidget.orqOpen(link.dataset.link); return }
  const src = e.target.closest('[data-go]')
  if (src) { go(src.dataset.go); return }
  const orq = e.target.closest('[data-goorq]')
  if (orq) { goOrq(orq.dataset.goorq); return }
  if (e.target.closest('[data-back]')) window.claudeWidget.setSource('todos')
})

function render (state) {
  document.documentElement.dataset.theme = state.theme
  const compact = !!state.compact
  const view = compact || state.source === 'todos' ? 'home' : state.source === 'orquestrador' ? 'orq' : 'source'
  const b = document.body
  b.classList.toggle('compact', compact)
  b.classList.toggle('view-home', view === 'home')
  b.classList.toggle('view-source', view === 'source')
  b.classList.toggle('view-orq', view === 'orq')
  $('pin').setAttribute('aria-pressed', String(!!state.pinned))
  $('legend').hidden = compact

  if (view === 'home') {
    renderHome(state)
    renderBanner('ok', null)
  } else if (view === 'orq') {
    renderOrq(state.orq)
    renderBanner('ok', null)
  } else {
    renderSource(state)
  }

  $('when').textContent = state.lastRead ? 'lido às ' + timeFmt.format(new Date(state.lastRead)) : ''
  window.claudeWidget.reportHeight(naturalHeight())
}

window.claudeWidget.onState(render)

$('refresh').addEventListener('click', () => window.claudeWidget.refresh())
$('hide').addEventListener('click', () => window.claudeWidget.hide())
$('compact').addEventListener('click', () => window.claudeWidget.toggleCompact())
$('pin').addEventListener('click', () => window.claudeWidget.togglePin())
