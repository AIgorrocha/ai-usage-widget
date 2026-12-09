'use strict'

const $ = id => document.getElementById(id)
const SVG_NS = 'http://www.w3.org/2000/svg'
const RING_R = 18.5
const RING_LEN = 2 * Math.PI * RING_R // circunferencia do anel de 40 px com traco 3

const COLOR = { ok: 'var(--ok)', warn: 'var(--warn)', crit: 'var(--crit)' }

const STATUS = {
  ok: { dot: 'ok', text: 'oauth' },
  expired: { dot: 'warn', text: 'token expirado' },
  offline: { dot: 'warn', text: 'sem conexão' },
  error: { dot: 'crit', text: 'erro' },
  loading: { dot: 'ok', text: 'lendo' }
}

const BANNER = {
  expired: 'Credencial expirou. Abra o Claude Code uma vez para renovar; o widget volta sozinho.',
  offline: 'Sem conexão com a API. Continua tentando, com intervalo cada vez maior.',
  error: null // usa a mensagem que vier do processo principal
}

// Todo texto que vem de fora (API, arquivo do orquestrador) entra por textContent.
function el (tag, cls, text) {
  const n = document.createElement(tag)
  if (cls) n.className = cls
  if (text != null) n.textContent = text
  return n
}

// Altura que a tela quer ter, mesmo que a janela esteja menor e o miolo esteja rolando.
function naturalHeight () {
  const widget = document.querySelector('.widget')
  const content = document.querySelector('.content')
  return widget.offsetHeight - content.clientHeight + content.scrollHeight
}

// ---------------------------------------------------------------- anel de cota

function svgEl (tag, attrs) {
  const n = document.createElementNS(SVG_NS, tag)
  for (const k of Object.keys(attrs)) n.setAttribute(k, attrs[k])
  return n
}

function makeRing () {
  const box = el('div', 'ring')
  box.setAttribute('role', 'img')
  const svg = svgEl('svg', { viewBox: '0 0 40 40', 'aria-hidden': 'true' })
  svg.appendChild(svgEl('circle', { class: 'rt', cx: 20, cy: 20, r: RING_R }))
  svg.appendChild(svgEl('circle', { class: 'rf', cx: 20, cy: 20, r: RING_R, transform: 'rotate(-90 20 20)' }))
  svg.appendChild(svgEl('line', { class: 'tick', visibility: 'hidden' }))
  box.appendChild(svg)
  box.appendChild(el('div', 'rv'))
  return box
}

function setRingValue (box, pct) {
  const rv = box.querySelector('.rv')
  rv.textContent = ''
  if (pct == null) {
    rv.textContent = '—'
  } else {
    rv.appendChild(document.createTextNode(String(pct)))
    rv.appendChild(el('small', null, '%'))
  }
  box.setAttribute('aria-label', pct == null ? 'sem dado' : `${pct}% usado`)
}

// elapsed: quanto da janela ja passou (0 a 100); marca o ritmo esperado no anel.
function setRing (box, pct, severity, elapsed) {
  const fill = box.querySelector('.rf')
  const p = pct == null ? 0 : Math.max(0, Math.min(100, pct))
  fill.style.strokeDasharray = String(RING_LEN)
  fill.style.strokeDashoffset = String(RING_LEN * (1 - p / 100))
  fill.style.stroke = COLOR[severity] || COLOR.ok
  fill.style.opacity = p > 0 ? '1' : '0' // traco de ponta redonda com 0% viraria um ponto
  setRingValue(box, pct)
  const tick = box.querySelector('.tick')
  if (!tick) return // o anel da sessao (no HTML) nao tem marca de ritmo
  if (elapsed == null) {
    tick.setAttribute('visibility', 'hidden')
  } else {
    const a = (elapsed / 100) * 2 * Math.PI - Math.PI / 2
    const at = r => [(20 + r * Math.cos(a)).toFixed(2), (20 + r * Math.sin(a)).toFixed(2)]
    const [x1, y1] = at(15)
    const [x2, y2] = at(22)
    tick.setAttribute('x1', x1)
    tick.setAttribute('y1', y1)
    tick.setAttribute('x2', x2)
    tick.setAttribute('y2', y2)
    tick.setAttribute('visibility', 'visible')
  }
}

// ---------------------------------------------------------------- janelas semanais

function makeRow () {
  const row = el('div', 'wrow')
  row.appendChild(makeRing())
  const text = el('div', 'wtext')
  text.appendChild(el('span', 'name'))
  text.appendChild(el('span', 'when'))
  row.appendChild(text)
  return row
}

function setRow (row, data, elapsed) {
  row.querySelector('.name').textContent = data.name
  row.querySelector('.when').textContent = data.when || ''
  setRing(row.querySelector('.ring'), data.pct, data.severity, elapsed)
}

// Reaproveita as linhas existentes: o numero de janelas semanais muda conforme
// a API passa a preencher outros modelos. Na vista de uma fonte cada janela e um cartao.
function renderRows (windows) {
  const box = $('rows')
  while (box.children.length > windows.length) box.lastChild.remove()
  while (box.children.length < windows.length) {
    const row = makeRow()
    row.classList.add('card')
    box.appendChild(row)
  }
  windows.forEach((w, i) => setRow(box.children[i], { ...w, when: w.when ? `reinicia ${w.when}` : '' }, null))
}

// Ritmo = % usado / % da semana decorrida. Abaixo de 0.45 sobra (candidato a
// descer o plano); acima de 1.15 estoura antes do reset. Limiares locais, nao da API.
function pace (w) {
  if (!w.startsAt || !w.resetsAt || w.pct == null) return null
  const el = Math.min(1, Math.max(0.02, (Date.now() - w.startsAt) / (w.resetsAt - w.startsAt)))
  const ratio = w.pct / (el * 100)
  const cls = ratio > 1.15 ? 'bad' : ratio < 0.45 ? 'low' : 'ok'
  return { elapsed: el * 100, ratio, cls, label: cls === 'bad' ? 'estoura' : cls === 'low' ? 'sobra' : 'no ritmo' }
}

let recoKey = ''
function renderReco (reco) {
  const box = $('reco')
  if (!reco || !reco.length) { box.hidden = true; recoKey = ''; return }
  box.hidden = false
  const key = JSON.stringify(reco)
  if (key === recoKey) return
  recoKey = key
  const list = $('reco-list')
  list.textContent = ''
  for (const r of reco) {
    const row = el('div', 'rrow ' + r.level)
    row.appendChild(el('span', 'rdot'))
    row.appendChild(el('span', 'rname', r.label))
    row.appendChild(el('span', 'rtext', r.text))
    list.appendChild(row)
  }
}

// Vista "Todos": um cartao por fonte e uma linha por janela semanal.
// Reconstroi o DOM so quando algo muda, senao o anel reanima a cada segundo.
let allKey = ''
function renderAll (all) {
  const hour = Math.floor(Date.now() / 3600000) // move o marcador uma vez por hora, sem reanimar o anel
  const key = JSON.stringify([hour, all.map(s => [s.key, s.plan, s.status, s.vm && s.vm.windows, s.vm && s.vm.session && s.vm.session.pct])])
  if (key === allKey) return
  allKey = key
  const box = $('rows')
  box.textContent = ''
  for (const src of all) {
    const card = el('div', 'card srccard s-' + src.key)
    const grp = el('div', 'grp')
    grp.appendChild(el('span', 'gdot'))
    grp.appendChild(el('span', 'gname', src.label))
    grp.appendChild(el('span', 'gplan', src.plan || ''))
    const gs = el('span', 'gsess')
    const sess = src.vm && src.vm.session
    if (sess) { gs.textContent = `5 h ${sess.pct}% · ${sess.countdown || ''}`; gs.classList.add(sess.severity || 'ok') }
    grp.appendChild(gs)
    card.appendChild(grp)
    const windows = (src.vm && src.vm.windows) || []
    if (!windows.length) {
      const row = makeRow()
      row.classList.add('empty', 'first')
      setRow(row, { name: src.status === 'ok' ? 'sem janela semanal' : (STATUS[src.status] || STATUS.ok).text, pct: null }, null)
      card.appendChild(row)
      box.appendChild(card)
      continue
    }
    windows.forEach((w, i) => {
      const row = makeRow()
      if (i === 0) row.classList.add('first')
      const p = pace(w)
      setRow(row, { ...w, when: w.when ? `reinicia ${w.when}` : '' }, p ? p.elapsed : null)
      if (p) {
        const v = el('span', 'verd ' + p.cls, p.label)
        v.title = `${w.pct}% usado com ${p.elapsed.toFixed(0)}% da semana passada (ritmo ${p.ratio.toFixed(2)}x)`
        row.appendChild(v)
      }
      card.appendChild(row)
    })
    box.appendChild(card)
  }
}

// Anel da sessao (5 h) ou da cota mensal (Kimi), no cartao do topo da vista de uma fonte.
function renderSession (session, cap) {
  $('meta-title').textContent = cap === 'mês' ? 'cota mensal' : 'sessão 5 h'
  const ring = $('session-ring')
  if (!session) {
    setRing(ring, null, 'ok', null)
    $('countdown').textContent = '—'
    $('reset-at').textContent = ''
    return
  }
  setRing(ring, session.pct, session.severity, null)
  $('countdown').textContent = session.countdown || '—'
  $('reset-at').textContent = session.at || ''
}

function renderSpend (spend) {
  const box = $('spend')
  if (!spend) { box.classList.add('off'); return }
  box.classList.remove('off')
  const money = $('spend-money')
  money.textContent = String(spend.used)
  if (spend.limit) money.appendChild(el('span', null, ` / ${spend.limit}`))
  const fill = $('spend-bar')
  fill.style.transform = `scaleX(${(spend.pct || 0) / 100})`
  // Credito e dinheiro, nao cota de uso: cor propria, para nao se confundir com
  // os aneis. So cede a vez quando a API sinaliza atencao ou risco.
  fill.style.background = spend.severity === 'ok' ? 'var(--accent)' : COLOR[spend.severity]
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

// ---------------------------------------------------------------- tokens por modelo

const compactNum = new Intl.NumberFormat('pt-BR', { notation: 'compact', maximumFractionDigits: 1 })

// Nome cru da API vira algo legivel: claude-opus-4-8 -> Opus 4.8
function prettyModel (id) {
  const m = /^claude-([a-z]+)-(\d+)(?:-(\d+))?/.exec(id)
  if (!m) return id
  const family = m[1][0].toUpperCase() + m[1].slice(1)
  return `${family} ${m[2]}${m[3] ? '.' + m[3] : ''}`
}

function makeTokenRow () {
  const row = el('div', 'trow')
  const top = el('div', 'top')
  top.appendChild(el('span', 'tname'))
  top.appendChild(el('span', 'tcalls'))
  top.appendChild(el('span', 'tval'))
  row.appendChild(top)
  const bar = el('div', 'bar')
  bar.appendChild(document.createElement('i'))
  row.appendChild(bar)
  return row
}

function renderTokens (tokens, days, busy) {
  const list = $('tokens-list')
  const note = $('tokens-note')

  $('tokens-spinner').hidden = !busy
  for (const b of $('tokens-range').children) {
    b.setAttribute('aria-pressed', String(Number(b.dataset.days) === days))
  }

  if (!tokens) {
    list.textContent = ''
    list.appendChild(el('div', 'tokens-empty', 'Lendo o histórico desta máquina…'))
    note.textContent = ''
    return
  }
  if (!tokens.models.length) {
    list.textContent = ''
    list.appendChild(el('div', 'tokens-empty', `Nenhuma conversa nos últimos ${tokens.days} dias.`))
    note.textContent = ''
    return
  }

  const rows = [...list.querySelectorAll('.trow')]
  while (rows.length > tokens.models.length) rows.pop().remove()
  list.querySelectorAll('.tokens-empty').forEach(e => e.remove())
  while (list.querySelectorAll('.trow').length < tokens.models.length) list.appendChild(makeTokenRow())

  const top = tokens.models[0].output || 1
  const nodes = list.querySelectorAll('.trow')
  tokens.models.forEach((m, i) => {
    const row = nodes[i]
    row.classList.toggle('alien', !m.isClaude)
    row.querySelector('.tname').textContent = prettyModel(m.model)
    row.querySelector('.tname').title = m.model
    row.querySelector('.tcalls').textContent = `${compactNum.format(m.calls)} resp.`
    row.querySelector('.tval').textContent = compactNum.format(m.output)
    const fill = row.querySelector('i')
    fill.style.transform = `scaleX(${Math.max(0.012, m.output / top)})`
    // Verde = consome a cota da conta. Cinza = passou pelo Claude Code, mas nao conta.
    fill.style.background = m.isClaude ? 'var(--ok)' : 'var(--t3)'
  })

  const rolavel = list.scrollHeight - list.clientHeight > 4
  list.classList.toggle('more', rolavel && list.scrollTop + list.clientHeight < list.scrollHeight - 4)

  const alien = tokens.models.filter(m => !m.isClaude).length
  note.textContent = alien
    ? 'Tokens de saída. As linhas em cinza são modelos de outros provedores: passaram pelo Claude Code, mas não consomem a cota da conta.'
    : 'Tokens de saída gerados nesta máquina. Não é o consumo da conta inteira.'
}

$('tokens-list').addEventListener('scroll', e => {
  const l = e.currentTarget
  l.classList.toggle('more', l.scrollTop + l.clientHeight < l.scrollHeight - 4)
})

// ---------------------------------------------------------------- orquestrador

let orqTab = 'rodando' // escolha so da tela; o main nao precisa saber
let orqKeys = { wait: '', list: '' }
let lastOrq = null

function fmtDataAge (min) {
  if (min == null) return null
  if (min < 60) return `${min} min`
  if (min < 1440) return `${Math.floor(min / 60)} h`
  return `${Math.floor(min / 1440)} d`
}

// Linha de resumo no topo de "Todos": Esperando voce N (destaque se N > 0), Rodando N, Parado N.
function renderOrqLine (orq) {
  const has = orq && orq.estado === 'ok' && orq.view
  $('ol-none').hidden = !!has
  $('ol-wait').hidden = !has
  $('ol-run').hidden = !has
  $('ol-stop').hidden = !has
  $('ol-old').hidden = !(has && orq.view.velho)
  if (!has) {
    $('ol-none').textContent = orq && orq.estado === 'carregando' ? 'Orquestrador: lendo…' : 'Orquestrador sem dados'
    return
  }
  const c = orq.view.contagens
  const fill = (id, label, n) => {
    const node = $(id)
    node.textContent = ''
    node.appendChild(document.createTextNode(label))
    node.appendChild(el('b', null, String(n)))
  }
  fill('ol-wait', 'Esperando você', c.esperando)
  $('ol-wait').classList.toggle('on', c.esperando > 0)
  fill('ol-run', 'Rodando', c.rodando)
  fill('ol-stop', 'Parado', c.parado)
}

// Reconstroi a lista so quando a estrutura muda; a idade e atualizada no lugar,
// para o botao nao sumir debaixo do mouse a cada minuto.
function renderOrqList (ul, items, kind, keyName) {
  const struct = JSON.stringify(items.map(i => [i.titulo, i.plataforma, i.agente, i.link || null, i.atencao]))
  const key = kind + struct
  if (orqKeys[keyName] !== key) {
    orqKeys[keyName] = key
    const focusKey = document.activeElement && ul.contains(document.activeElement) ? document.activeElement.dataset.fk : null
    ul.textContent = ''
    if (!items.length) {
      const li = el('li', 'oempty', kind === 'wait' ? 'Nada esperando você agora.' : 'Nada nesta lista.')
      ul.appendChild(li)
    }
    items.forEach((it, i) => {
      const li = el('li', 'oitem')
      const text = el('div', 'otext')
      text.appendChild(el('span', 'otitle', it.titulo))
      const meta = el('div', 'ometa')
      const parts = [it.plataforma, it.agente && it.agente !== it.plataforma ? it.agente : ''].filter(Boolean)
      if (parts.length) meta.appendChild(el('span', null, parts.join(' · ')))
      meta.appendChild(el('span', 'age'))
      if (kind !== 'wait' && it.atencao) meta.appendChild(el('span', 'age warn', 'precisa de atenção'))
      text.appendChild(meta)
      li.appendChild(text)
      if (kind === 'wait' && it.link) {
        const b = el('button', 'obtn', 'Abrir')
        b.type = 'button'
        b.dataset.fk = 'open-' + i
        b.dataset.link = it.link
        b.setAttribute('aria-label', 'Abrir: ' + it.titulo)
        li.appendChild(b)
      }
      ul.appendChild(li)
    })
    if (focusKey) {
      const again = [...ul.querySelectorAll('[data-fk]')].find(n => n.dataset.fk === focusKey)
      if (again) again.focus()
    }
  }
  ul.querySelectorAll('.oitem').forEach((li, i) => {
    const it = items[i]
    const age = li.querySelector('.age')
    age.textContent = it.idadeTexto || ''
    age.className = 'age' + (kind === 'wait' && it.nivel !== 'ok' ? ' ' + it.nivel : '')
    age.title = it.idadeMin == null ? '' : `parado há ${it.idadeMin} min`
  })
}

function renderOrqTokens (t) {
  const badge = $('tk-badge')
  const label = { ok: 'ok', alerta: 'alerta', sem_dado: 'sem dado' }[t.situacao] || 'sem dado'
  badge.className = 'badge ' + (label === 'sem dado' ? 'sem_dado' : t.situacao)
  badge.textContent = label === 'alerta' && t.alertas > 1 ? `alerta · ${t.alertas}` : label
  $('tk-when').textContent = t.geradoEm
    ? 'conferido em ' + new Date(t.geradoEm).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })
    : ''
  const info = $('tk-info')
  info.hidden = !(t.situacao === 'alerta' && t.titulosAlerta.length)
  info.textContent = t.titulosAlerta.join(' · ')
}

function renderOrq (orq, compact) {
  lastOrq = orq
  const has = orq && orq.estado === 'ok' && orq.view
  $('orq-stats').hidden = !has
  $('orq-body').hidden = !has || !!compact
  $('orq-empty').hidden = !!has
  $('orq-notify').setAttribute('aria-checked', String(!!(orq && orq.notify)))

  if (!has) {
    const carregando = orq && orq.estado === 'carregando'
    $('orq-empty').querySelector('b').textContent = carregando ? 'Lendo o quadro…' : 'Orquestrador sem dados'
    $('orq-empty-why').textContent = carregando
      ? ''
      : orq && orq.motivo === 'quebrado'
        ? 'O arquivo do quadro existe, mas não consegui ler. Tento de novo em 30 segundos.'
        : 'Não achei o arquivo do quadro. Se o orquestrador estiver rodando, ele aparece aqui sozinho.'
    $('orq-note').hidden = true
    return
  }

  const v = orq.view
  for (const s of $('orq-stats').children) {
    const n = v.contagens[s.dataset.k]
    s.querySelector('.n').textContent = String(n)
    s.classList.toggle('hot', s.dataset.k === 'esperando' && n > 0)
  }
  const note = $('orq-note')
  note.hidden = !v.velho
  if (v.velho) {
    const when = fmtDataAge(v.idadeDadoMin)
    $('orq-note-text').textContent = when
      ? `Dado de há ${when}. O orquestrador pode estar parado; os números abaixo podem não valer mais.`
      : 'Não consegui confirmar a data do dado. O orquestrador pode estar parado.'
  }
  if (compact) return

  for (const b of $('orq-seg').children) {
    b.setAttribute('aria-pressed', String(b.dataset.tab === orqTab))
    b.querySelector('.cnt').textContent = String(v.contagens[b.dataset.tab])
  }
  renderOrqList($('orq-wait'), v.esperando, 'wait', 'wait')
  renderOrqList($('orq-list'), v[orqTab], orqTab, 'list')
  renderOrqTokens(v.tokens)
}

$('orq-seg').addEventListener('click', e => {
  const b = e.target.closest('button')
  if (!b) return
  orqTab = b.dataset.tab
  orqKeys.list = ''
  if (lastOrq) renderOrq(lastOrq, false)
  window.claudeWidget.reportHeight(naturalHeight())
})

$('orq-wait').addEventListener('click', e => {
  const b = e.target.closest('.obtn')
  if (b && b.dataset.link) window.claudeWidget.orqOpen(b.dataset.link) // o main valida de novo
})

$('orq-notify').addEventListener('click', () => {
  window.claudeWidget.setOrqNotify($('orq-notify').getAttribute('aria-checked') !== 'true')
})

$('orqline').addEventListener('click', () => window.claudeWidget.setSource('orquestrador'))

// ---------------------------------------------------------------- tela

$('banner').addEventListener('click', () => {
  if ($('banner').classList.contains('act')) window.claudeWidget.kimiWebLogin()
})

$('tokens-range').addEventListener('click', e => {
  const b = e.target.closest('button')
  if (b) window.claudeWidget.setTokenDays(Number(b.dataset.days))
})

function ago (ms) {
  if (ms == null) return ''
  const s = Math.max(0, Math.round(ms / 1000))
  if (s < 60) return `há ${s} s`
  const m = Math.round(s / 60)
  if (m < 60) return `há ${m} min`
  return `há ${Math.round(m / 60)} h`
}

function renderSourceTabs (source, available) {
  for (const b of $('source-tabs').children) {
    const src = b.dataset.source
    if (src !== 'claude' && src !== 'todos' && src !== 'orquestrador') b.hidden = !available[src]
    b.setAttribute('aria-pressed', String(src === source))
  }
}

function render (state) {
  document.documentElement.dataset.theme = state.theme
  document.body.classList.toggle('compact', !!state.compact)
  document.body.classList.toggle('stale', !!state.stale)
  $('pin').setAttribute('aria-pressed', String(!!state.pinned))

  const todos = state.source === 'todos'
  const orqView = state.source === 'orquestrador'
  document.body.classList.toggle('todos', todos)
  document.body.classList.toggle('orq', orqView)

  $('plan').textContent = todos || orqView ? 'AI Usage' : (state.plan || '—')
  renderSourceTabs(state.source, { codex: state.codexAvailable, kimi: state.kimiAvailable, grok: state.grokAvailable })
  // No compacto os tabs somem (nao cabem); o nome da fonte migra pra aqui do lado do plano.
  $('who-source').textContent = (todos ? 'semana' : state.source) + ' · '

  // A aba de tokens le o disco do Claude Code: nao existe equivalente pro Codex/Kimi ainda.
  const claudeSource = state.source === 'claude'
  $('chev').hidden = !claudeSource

  const vm = state.vm
  $('legend').hidden = !todos || !!state.compact
  renderReco(todos && !state.compact ? state.reco : null)
  renderOrqLine(state.orq)

  if (orqView) {
    if (allKey) { $('rows').textContent = ''; allKey = '' }
    renderOrq(state.orq, !!state.compact)
    renderBanner('ok', null)
  } else if (todos) {
    renderAll(state.all || [])
    renderBanner('ok', null)
  } else {
    // Saindo da vista "Todos": os cartoes por fonte nao sao janelas simples, limpa antes de reaproveitar.
    if (allKey) { $('rows').textContent = ''; allKey = '' }
    // No Kimi o anel grande e a cota mensal do site. 5 h continua numa linha.
    let gauge = vm && vm.session
    let cap = '5 h'
    let rows = (vm && vm.windows) || []
    if (state.source === 'kimi') {
      const month = rows.find(w => w.name === 'Mês')
      if (month) {
        gauge = { pct: month.pct, countdown: month.when, at: '', severity: month.severity }
        cap = 'mês'
        rows = rows.filter(w => w.name !== 'Mês')
        if (vm.session) rows = [{ name: '5 h', pct: vm.session.pct, when: vm.session.at || '', severity: vm.session.severity }, ...rows]
      }
    }
    renderSession(gauge, cap)
    renderRows(rows)
    renderSpend(vm && vm.spend)
    const webPrompt = state.source === 'kimi' && (state.kimiWeb === 'missing' || state.kimiWeb === 'expired')
      ? (state.kimiWeb === 'expired'
        ? 'O login do site expirou. Clique para entrar de novo.'
        : 'A cota mensal do site não entra no Kimi Code. Clique para entrar na conta.')
      : null
    if (webPrompt && state.status === 'ok') renderBanner('warn', webPrompt, true)
    else renderBanner(state.status, state.message)
  }

  $('countdown').title = state.stale ? 'último valor conhecido' : ''

  // No compacto o anel ja mostra a sessao; aqui so cabe a semana.
  $('compact-line').textContent = vm && vm.windows[0] ? `${vm.windows[0].name.toLowerCase()} ${vm.windows[0].pct}%` : ''

  const s = STATUS[state.status] || STATUS.ok
  $('status-dot').style.background = COLOR[s.dot]
  $('status-text').textContent = orqView ? 'orquestrador' : s.text
  $('ago').textContent = orqView ? '' : ago(state.age)

  const tokensOpen = claudeSource && !!state.tokensOpen
  $('tokens').classList.toggle('on', tokensOpen && !state.compact)
  $('foot').setAttribute('aria-expanded', String(tokensOpen))
  if (tokensOpen && !state.compact) renderTokens(state.tokens, state.tokenDays, state.tokensBusy)

  window.claudeWidget.reportHeight(naturalHeight())
}

window.claudeWidget.onState(render)

$('refresh').addEventListener('click', () => window.claudeWidget.refresh())
$('hide').addEventListener('click', () => window.claudeWidget.hide())
$('compact').addEventListener('click', () => window.claudeWidget.toggleCompact())
$('pin').addEventListener('click', () => window.claudeWidget.togglePin())
$('foot').addEventListener('click', () => { if (!$('chev').hidden) window.claudeWidget.toggleTokens() })
$('source-tabs').addEventListener('click', e => {
  const b = e.target.closest('button')
  if (b && !b.hidden) window.claudeWidget.setSource(b.dataset.source)
})
