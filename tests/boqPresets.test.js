import test from 'node:test'
import assert from 'node:assert/strict'
import { customerHeadingLabel } from '../src/lib/boqPresets.js'
import { belongsToOtherCategory, buildPresets, categoryName, collectPresetRows, findPresetCategory, findPresetItem } from '../src/lib/boqPresets.js'

const item = (o) => ({ item_name: '', unit: '', material_unit_cost: '', ...o })

test('starts with the 13 headings of the sheet and their items', () => {
  const presets = buildPresets()
  assert.equal(presets.length, 13)
  assert.ok(presets.every((c) => c.items.length > 0))
  assert.equal(findPresetItem(presets[0], 'longi 650').unit_cost, 3550)
})

test('headings carry no number; numbered rows saved earlier map to the same heading', () => {
  const presets = buildPresets([{ category: '1. PV MODULE', item_name: 'แผงใหม่', unit: 'แผง' }])
  assert.equal(presets.length, 13)
  assert.equal(presets[0].name, 'PV MODULE')
  assert.ok(presets.every((c) => !/^\d/.test(c.name)))
  assert.ok(findPresetItem(presets[0], 'แผงใหม่'))
  assert.equal(categoryName('12. Cost'), 'Cost')
  assert.equal(categoryName('1.5 kW Pump'), '1.5 kW Pump')
})

test('remembers a typed heading and item, then shows it for that heading only', () => {
  const rows = collectPresetRows(
    [{ name: 'abc', touched: true, items: [item({ item_name: 'nmvc', unit: 'ชุด', material_unit_cost: '50', touched: true })] }],
    buildPresets()
  )
  const presets = buildPresets(rows)
  assert.deepEqual(findPresetCategory(presets, 'ABC').items.map((i) => [i.item_name, i.unit, i.unit_cost]), [['nmvc', 'ชุด', 50]])
  assert.equal(presets.filter((c) => findPresetItem(c, 'nmvc')).length, 1)
})

test('deleted item stays deleted when an old BOQ is saved again, returns when picked again', () => {
  const category = '1. PV MODULE'
  const hidden = [{ category, item_name: 'Longi 650', is_hidden: true }]
  const presets = buildPresets(hidden)
  assert.equal(findPresetItem(presets[0], 'Longi 650'), undefined)
  const line = item({ item_name: 'Longi 650', unit: 'Panel', material_unit_cost: '3550' })
  assert.deepEqual(collectPresetRows([{ name: category, items: [line] }], presets), [])
  const again = collectPresetRows([{ name: category, items: [{ ...line, touched: true }] }], presets)
  assert.ok(findPresetItem(buildPresets([...hidden, ...again])[0], 'Longi 650'))
})

test('old headings loaded from a saved BOQ are not added to the list', () => {
  const rows = collectPresetRows([{ name: '2. งานอินเวอร์เตอร์ (Inverters)', items: [item({ item_name: 'x', touched: true })] }], buildPresets())
  assert.deepEqual(rows, [])
})

test('known item: new price is remembered, blank price keeps the old one, no change writes nothing', () => {
  const presets = buildPresets()
  const save = (cost) => collectPresetRows([{ name: '1. PV MODULE', items: [item({ item_name: 'Longi 650', unit: 'Panel', material_unit_cost: cost })] }], presets)
  assert.equal(save('3600')[0].unit_cost, 3600)
  assert.deepEqual(save(''), [])
  assert.deepEqual(save('3550'), [])
})

test('changing the heading: items of other headings are foreign, shared and self-typed items are not', () => {
  const presets = buildPresets()
  const foreign = (heading, name) => belongsToOtherCategory(presets, heading, name)
  assert.equal(foreign('1. PV MODULE', 'MC4'), true)
  assert.equal(foreign('8. Electrical Unit', 'IMC Coupling 1"'), false)
  assert.equal(foreign('1. PV MODULE', 'ของพิมพ์เอง'), false)
  assert.equal(foreign('หัวข้อใหม่', 'MC4'), true)
})

test('customer heading labels follow the company sample, unknown headings keep their name', () => {
  assert.strictEqual(customerHeadingLabel('1. PV MODULE'), 'แผงโซล่าเซลล์')
  assert.strictEqual(customerHeadingLabel('BATTERY'), 'ระบบแบตเตอรี่สำรอง (Battery)')
  assert.strictEqual(customerHeadingLabel('GATE WAY'), 'GATE WAY')
  assert.strictEqual(customerHeadingLabel('งานเพิ่ม'), 'งานเพิ่ม')
})
