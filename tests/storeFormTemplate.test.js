import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const read = (n) => readFileSync(new URL(`../src/pages/store/${n}.jsx`, import.meta.url), 'utf8')

test('issue, return and loan forms are built from the same parts', () => {
  for (const [page, color] of [['IssueForm', 'issue'], ['AdjustStock', 'return'], ['LoanFormModal', 'loan']]) {
    const src = read(page)
    for (const part of ['<FormStep no={1}', 'Step no={2}', '<FormStep no={3}', '<ChoiceCard', 'className={FORM_FOOTER}', 'className={FORM_LABEL}', `TASK_COLOR.${color}`]) {
      assert.ok(src.includes(part), `${page}: ${part}`)
    }
  }
})

test('returning a loan is three steps in the same card style, and keeps to loans that still owe', () => {
  const src = read('LoanReturnPanel')
  for (const no of [1, 2, 3]) assert.ok(src.includes(`<FormStep no={${no}}`), String(no))
  assert.match(src, /loansOfTab\(views, 'owed'\)/)
})

test('each task has the same color in its form and on its card', () => {
  const parts = read('StoreFormParts')
  const cards = read('StoreActions')
  for (const [task, path] of [['issue', '/store/issue/new'], ['return', '/store/adjust'], ['loan', '/store/loans']]) {
    const color = parts.match(new RegExp(`${task}: '\\[--mod:(#\\w+)\\]`))[1]
    assert.ok(cards.split(`'${path}'`)[1].split('},')[0].includes(`[--mod:${color}]`), task)
  }
})
