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

test('every task page shows its own history from one shared part, hidden until asked for', () => {
  for (const [page, task] of [['IssueForm', "'issue'|\"issue\""], ['AdjustStock', "'return' : 'damage'"], ['LoansPage', '"loan"']]) {
    assert.match(read(page), new RegExp(`<TaskHistory [^>]*task=[^>]*(${task})`), page)
  }
  const part = read('TaskHistory')
  assert.match(part, /\[open, setOpen\] = useState\(false\)/)
  assert.match(part, /\/store\/issues\?tab=/)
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

test('list filters keep the colored icon on every choice', () => {
  for (const page of ['ReceiptsList', 'IssueList', 'LoansPage', 'TaskHistory']) assert.doesNotMatch(read(page), /hideIcon/, page)
  assert.doesNotMatch(read('../../components/accounting/AccountingDateFilter'), /hideIcon/)
})
