/** True only when PostgREST says the function does not exist (schema not migrated / not reloaded). */
export function isRpcMissing(err) {
  return err?.code === 'PGRST202' || /Could not find the function/i.test(err?.message || '')
}
