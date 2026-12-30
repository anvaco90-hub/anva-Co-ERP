// Year rollover (2027): dates the app builds must stay in the local (Thai) calendar day.
process.env.TZ = 'Asia/Bangkok'

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { localYmd, localToday } from '../src/lib/dates.js'
import { getDashboardPeriodPresets } from '../src/lib/dashboardUtils.js'
import { getAvailableAccountingYears } from '../src/lib/accountingDateFilter.js'

describe('local dates around 1 Jan 2027 (Asia/Bangkok)', () => {
  it('the TZ override is active, so the UTC idiom really shifts a day', () => {
    assert.equal(new Date(2027, 0, 1).toISOString().slice(0, 10), '2026-12-31')
  })

  it('localYmd keeps local midnight on 1 Jan in the new year', () => {
    assert.equal(localYmd(new Date(2027, 0, 1)), '2027-01-01')
    assert.equal(localYmd(new Date(2027, 0, 1, 6, 59)), '2027-01-01')
    assert.equal(localYmd(new Date(2026, 11, 31, 23, 59)), '2026-12-31')
  })

  it('localToday returns YYYY-MM-DD', () => {
    assert.match(localToday(), /^\d{4}-\d{2}-\d{2}$/)
  })
})

describe('getDashboardPeriodPresets', () => {
  it('reproduces the demo presets for 13 Nov 2026', () => {
    const presets = getDashboardPeriodPresets(new Date(2026, 10, 13))
    assert.deepEqual(presets.map((p) => p.label), ['ปี 2569', 'ไตรมาส 4', 'พ.ย. 69', 'ต.ค. 69'])
    assert.deepEqual(presets.map((p) => p.title), [
      'ปี พ.ศ. 2569 (2026 ทั้งปี)',
      'ไตรมาสที่ 4 / 2569 (ต.ค. - ธ.ค. 2026)',
      'ประจำเดือน พฤศจิกายน 2569 (Nov 2026)',
      'ประจำเดือน ตุลาคม 2569 (Oct 2026)',
    ])
    assert.deepEqual(presets[0], {
      id: 'year', label: 'ปี 2569', title: 'ปี พ.ศ. 2569 (2026 ทั้งปี)',
      filterYear: '2026', filterMonth: 'all', start: '', end: '',
    })
    assert.equal(presets[1].start, '2026-10-01')
    assert.equal(presets[1].end, '2026-12-31')
    assert.equal(presets[2].filterYear, '2026')
    assert.equal(presets[2].filterMonth, '11')
    assert.equal(presets[3].filterMonth, '10')
  })

  it('follows the clock into 2027 (January: previous month is Dec 2026)', () => {
    const presets = getDashboardPeriodPresets(new Date(2027, 0, 5))
    assert.deepEqual(presets.map((p) => p.label), ['ปี 2570', 'ไตรมาส 1', 'ม.ค. 70', 'ธ.ค. 69'])
    assert.equal(presets[0].filterYear, '2027')
    assert.equal(presets[1].start, '2027-01-01')
    assert.equal(presets[1].end, '2027-03-31')
    assert.equal(presets[2].filterYear, '2027')
    assert.equal(presets[2].filterMonth, '1')
    assert.equal(presets[3].filterYear, '2026')
    assert.equal(presets[3].filterMonth, '12')
  })

  it('year options for 2027 include 2027 and 2026', () => {
    const years = getAvailableAccountingYears(2027)
    assert.ok(years.includes(2028) && years.includes(2027) && years.includes(2026) && years.includes(2022))
  })
})

describe('source scan: no UTC day or hard-coded year in screens', () => {
  const files = []
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name)
      if (e.isDirectory()) walk(p)
      else if (/\.(js|jsx)$/.test(e.name)) files.push(p)
    }
  }
  walk(fileURLToPath(new URL('../src', import.meta.url)))

  it('no "today" taken from the UTC ISO string', () => {
    const bad = /(new Date\(\)|\bnow|\btoday|\bfirstDay|\bpast\d+|\bp)\.toISOString\(\)\.(slice\(0, ?(10|7)\)|slice\(2, ?7\)|split\('T'\)\[0\])/
    // a Date built from local parts (new Date(y, m, 1), "T00:00:00" local) is a day early once turned into UTC text
    const localMidnight = /new Date\([\w.]+, [\w.]+, 1\)\.toISOString\(\)|\(d\) => d\.toISOString\(\)\.slice\(0, 10\)/
    const hits = []
    for (const f of files) {
      fs.readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
        if (bad.test(line) || localMidnight.test(line)) hits.push(`${path.relative(process.cwd(), f)}:${i + 1}`)
      })
    }
    assert.deepEqual(hits, [])
  })

  it('no "this year" label hard-coded to 2569', () => {
    const hits = files.filter((f) => fs.readFileSync(f, 'utf8').includes('ปีนี้ (2569)'))
    assert.deepEqual(hits, [])
  })
})
