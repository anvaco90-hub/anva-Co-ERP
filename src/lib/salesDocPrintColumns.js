export const DEFAULT_PRINT_COLUMNS = { quantity: true, unit: true, unitPrice: true, discount: true, lineTotal: true }

const ORDER = ['quantity', 'unit', 'unitPrice', 'discount', 'lineTotal']

export const visibleItemColumns = (opts) => ORDER.filter((k) => opts[k])
