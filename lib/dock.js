'use strict'

// Aba recolhida: meio da borda direita de cada monitor.
function tabRect (area, tabW, tabH) {
  return {
    x: area.x + area.width - tabW,
    y: Math.round(area.y + (area.height - tabH) / 2),
    width: tabW,
    height: tabH
  }
}

function tabsForDisplays (displays, tabW, tabH) {
  return displays.filter(d => d.workArea).map(d => ({ id: d.id, ...tabRect(d.workArea, tabW, tabH) }))
}

module.exports = { tabRect, tabsForDisplays }
