'use strict'

// Logica da tela inicial, sem DOM: aneis concentricos, ritmo da semana, cartoes e avatares.
// Roda no Node (testes) e na tela (script comum, sem require): ver o fim do arquivo.
;(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) module.exports = factory()
  else root.HomeModel = factory()
})(typeof self !== 'undefined' ? self : this, function () {
  const MONTH = 'Mês'
  const ROLE_LABEL = { semana: 'semana', '5h': '5 h', modelo: 'modelo', mes: 'mês' }

  function ring (role, src, extra) {
    return { role, label: ROLE_LABEL[role], pct: src.pct == null ? null : src.pct, severity: src.severity || 'ok', ...extra }
  }

  // Ate 3 aneis, de fora para dentro: semana, 5 h, modelo (ou mes, no Kimi).
  // O papel de cada anel nao muda quando falta um: a cor continua sendo a mesma.
  function ringRoles (src) {
    const vm = src && src.vm
    if (!vm) return []
    const windows = Array.isArray(vm.windows) ? vm.windows : []
    const nonMonth = windows.filter(w => w.name !== MONTH)
    const month = windows.find(w => w.name === MONTH)
    const out = []
    let monthUsed = false
    const fromWindow = (role, w) => ring(role, w, { name: w.name, when: w.when || '', startsAt: w.startsAt || null, resetsAt: w.resetsAt || null })

    if (nonMonth[0]) out.push(fromWindow('semana', nonMonth[0]))
    else if (month) { out.push(fromWindow('mes', month)); monthUsed = true }

    if (vm.session) {
      out.push(ring('5h', vm.session, { name: 'Sessão 5 h', when: vm.session.at || '', countdown: vm.session.countdown || '' }))
    }

    if (nonMonth[1]) out.push(fromWindow('modelo', nonMonth[1]))
    else if (month && !monthUsed) out.push(fromWindow('mes', month))

    return out.slice(0, 3)
  }

  // Ritmo = % usado / % da semana decorrida. Abaixo de 0.45 sobra (candidato a
  // descer o plano); acima de 1.15 estoura antes do reset. Limiares locais, nao da API.
  function pace (w, now = Date.now()) {
    if (!w || !w.startsAt || !w.resetsAt || w.pct == null) return null
    const span = w.resetsAt - w.startsAt
    if (!(span > 0)) return null
    const el = Math.min(1, Math.max(0.02, (now - w.startsAt) / span))
    const ratio = w.pct / (el * 100)
    const cls = ratio > 1.15 ? 'bad' : ratio < 0.45 ? 'low' : 'ok'
    return { elapsed: el * 100, ratio, cls, label: cls === 'bad' ? 'estoura' : cls === 'low' ? 'sobra' : 'no ritmo' }
  }

  // O veredito e o ritmo do anel de fora (a janela mais longa da fonte).
  function verdict (roles, now) {
    const outer = roles && roles[0]
    return outer && (outer.role === 'semana' || outer.role === 'mes') ? pace(outer, now) : null
  }

  // Cartoes de "Esperando voce": ate max (6). Passou disso, o ultimo vira "+N esperando".
  function waitingSlots (items, total, max) {
    const list = Array.isArray(items) ? items : []
    const n = Math.max(total || 0, list.length)
    if (n <= max) return { items: list.slice(0, max), extra: 0 }
    return { items: list.slice(0, max - 1), extra: n - (max - 1) }
  }

  function avatarList (platforms, max) {
    const list = Array.isArray(platforms) ? platforms : []
    return { shown: list.slice(0, max), rest: Math.max(0, list.length - max) }
  }

  // Nome sob o avatar: ate 2 linhas (quebra no 1o espaco), 2a linha com no maximo 11 letras.
  function avatarName (nome) {
    const t = String(nome == null ? '' : nome).trim()
    const i = t.indexOf(' ')
    if (i < 0) return t
    const rest = t.slice(i + 1).trim()
    return t.slice(0, i) + '\n' + (rest.length > 11 ? rest.slice(0, 10) + '…' : rest)
  }

  const RECO_VERB = { bad: 'subir', low: 'descer', ok: 'manter', wait: 'coletando dados' }
  const RECO_RANK = { bad: 0, low: 1, ok: 2, wait: 3 }

  function recoSummary (reco) {
    if (!Array.isArray(reco) || !reco.length) return null
    const sorted = [...reco].sort((a, b) => (RECO_RANK[a.level] ?? 9) - (RECO_RANK[b.level] ?? 9))
    return {
      count: reco.filter(r => r.level === 'bad' || r.level === 'low').length,
      worst: sorted[0].level,
      line: sorted.map(r => `${r.label}: ${RECO_VERB[r.level] || r.level}`).join(' · ')
    }
  }

  // Detalhe do cartao: a cor nunca vai sozinha, a palavra (atrasado, urgente) vem junto.
  function waitingDetail (item) {
    const parts = []
    if (item.plataforma) parts.push(item.plataforma)
    if (item.idadeTexto) parts.push(item.idadeTexto)
    if (item.nivel === 'crit') parts.push('urgente')
    else if (item.nivel === 'warn') parts.push('atrasado')
    return {
      text: parts.length ? parts.join(' · ') : 'esperando você',
      tone: item.nivel === 'crit' ? 'crit' : item.nivel === 'warn' ? 'warn' : 'info'
    }
  }

  return { ringRoles, pace, verdict, waitingSlots, avatarList, avatarName, recoSummary, waitingDetail, ROLE_LABEL }
})
