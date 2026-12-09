'use strict'

const COLOR = { ok: '#2FBF71', warn: '#F5A524', crit: '#F04E4E' }
const tab = document.getElementById('tab')
const params = new URLSearchParams(location.search)

function paint (sev) {
  tab.style.boxShadow = 'inset 3px 0 0 ' + (COLOR[sev] || COLOR.ok)
}

paint(params.get('sev'))
tab.addEventListener('click', () => window.dock.expand(params.get('display')))
window.dock.onColor(paint)
