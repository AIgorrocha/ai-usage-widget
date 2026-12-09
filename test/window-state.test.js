'use strict'

const { test } = require('node:test')
const assert = require('node:assert/strict')
const { fitInto } = require('../lib/window-state')

const A = { x: 0, y: 0, width: 1920, height: 1040 }
const B = { x: -1920, y: 0, width: 1920, height: 1080 }

test('janela que cabe fica onde esta', () => {
  assert.deepEqual(fitInto({ x: 100, y: 100, width: 600, height: 500 }, [A]), { x: 100, y: 100 })
})

test('janela que passa da borda direita volta para dentro da area util', () => {
  assert.deepEqual(fitInto({ x: 1700, y: 100, width: 600, height: 500 }, [A]), { x: 1320, y: 100 })
})

test('janela que passa da borda de baixo sobe', () => {
  assert.deepEqual(fitInto({ x: 100, y: 900, width: 600, height: 500 }, [A]), { x: 100, y: 540 })
})

test('janela mais alta que a area util fica alinhada ao topo', () => {
  assert.deepEqual(fitInto({ x: 100, y: 300, width: 600, height: 2000 }, [A]), { x: 100, y: 0 })
})

test('com dois monitores, reencaixa no monitor onde a maior parte da janela esta', () => {
  assert.deepEqual(fitInto({ x: -500, y: 50, width: 600, height: 400 }, [A, B]), { x: -600, y: 50 }) // 500 px em B e 100 em A
})

test('janela fora de qualquer monitor vai para o primeiro', () => {
  assert.deepEqual(fitInto({ x: 9000, y: 9000, width: 600, height: 400 }, [A, B]), { x: 1320, y: 640 })
})

test('sem monitores devolve a posicao como esta', () => {
  assert.deepEqual(fitInto({ x: 5, y: 6, width: 600, height: 400 }, []), { x: 5, y: 6 })
})
