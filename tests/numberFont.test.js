import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import config from '../tailwind.config.js'

test('numbers use the same font as the text, with equal digit widths', () => {
  const { sans, mono } = config.theme.extend.fontFamily
  assert.deepEqual(mono, sans)
  assert.match(readFileSync('src/index.css', 'utf8'), /\bbody\s*\{[^}]*font-variant-numeric: tabular-nums/)
})

test('the screen uses Sarabun, the same font as printed paper', () => {
  const css = readFileSync('src/index.css', 'utf8')
  assert.equal(config.theme.extend.fontFamily.sans[0], 'Sarabun')
  assert.match(css, /\bhtml\s*\{\s*font-family: 'Sarabun'/)
  for (const text of [css, readFileSync('index.html', 'utf8')]) {
    assert.match(text, /family=Sarabun:wght@/)
    assert.doesNotMatch(text, /IBM[ +]Plex/)
  }
})
