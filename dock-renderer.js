'use strict'

const COLOR = { ok: '#30D158', warn: '#FF9F0A', crit: '#FF453A' }
const tab = document.getElementById('tab')
const params = new URLSearchParams(location.search)

function paint (sev) {
  tab.style.boxShadow = 'inset 3px 0 0 ' + (COLOR[sev] || COLOR.ok)
}

paint(params.get('sev'))
tab.addEventListener('click', () => window.dock.expand(params.get('display')))
window.dock.onColor(paint)
