'use strict'

const { test } = require('node:test')
const assert = require('node:assert/strict')
const { tabRect, tabsForDisplays } = require('../lib/dock')

test('aba recolhida fica no meio da borda direita', () => {
  assert.deepEqual(
    tabRect({ x: -1920, y: 0, width: 1920, height: 1080 }, 14, 96),
    { x: -14, y: 492, width: 14, height: 96 }
  )
})

test('minimizado cria uma aba por monitor', () => {
  const tabs = tabsForDisplays([
    { id: 1, workArea: { x: -1920, y: 0, width: 1920, height: 1080 } },
    { id: 2, workArea: { x: 0, y: 0, width: 1920, height: 1040 } }
  ], 14, 96)
  assert.equal(tabs.length, 2)
  assert.equal(tabs[0].id, 1)
  assert.equal(tabs[0].x, -14)
  assert.equal(tabs[1].id, 2)
  assert.equal(tabs[1].x, 1906)
  assert.equal(tabs[1].y, 472)
})
