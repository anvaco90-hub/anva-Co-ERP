// A copied record shares the file of the original, so a file may be deleted only when no row points at it.
// Any doubt (query error, no count) means "in use": a leftover file is harmless, a deleted one is gone.
export async function isFileUnused(client, table, columns, key) {
  const results = await Promise.all(
    columns.map((col) => client.from(table).select('id', { count: 'exact', head: true }).eq(col, key)),
  )
  return results.every(({ count, error }) => !error && count === 0)
}
