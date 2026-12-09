'use strict'

const fs = require('node:fs')
const crypto = require('node:crypto')
const { CredsError } = require('./creds')

// Login do site (kimi.ai), separado do OAuth do Kimi Code. O arquivo fica
// no userData do widget; o CLI nao le esta pasta.
function parse (text) {
  let json
  try {
    json = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text)
  } catch {
    throw new CredsError('BAD_JSON', 'O arquivo de login do site do Kimi não é um JSON válido.')
  }

  const accessToken = json && json.access_token
  const refreshToken = json && typeof json.refresh_token === 'string' ? json.refresh_token : ''
  if (typeof accessToken !== 'string' || accessToken === '') {
    throw new CredsError('BAD_SHAPE', 'Login do site do Kimi sem token utilizável.')
  }
  const host = typeof json.host === 'string' ? json.host : ''
  return { accessToken, refreshToken, host }
}

function readCreds (file) {
  let text
  try {
    text = fs.readFileSync(file, 'utf8')
  } catch (err) {
    if (err.code === 'ENOENT') {
      throw new CredsError('NO_FILE', 'Login do site do Kimi não encontrado nesta máquina.')
    }
    throw new CredsError('UNREADABLE', 'Não foi possível ler o login do site do Kimi.')
  }
  return parse(text)
}

function writeCreds (file, creds) {
  const dir = require('node:path').dirname(file)
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  const wire = {
    access_token: creds.accessToken,
    refresh_token: creds.refreshToken || '',
    host: creds.host || ''
  }
  const tmp = `${file}.tmp.${process.pid}.${crypto.randomBytes(4).toString('hex')}`
  const data = Buffer.from(JSON.stringify(wire) + '\n', 'utf8')
  const fd = fs.openSync(tmp, 'w', 0o600)
  try {
    fs.writeSync(fd, data)
    fs.fsyncSync(fd)
  } finally {
    fs.closeSync(fd)
  }
  fs.renameSync(tmp, file)
}

module.exports = { parse, readCreds, writeCreds }
