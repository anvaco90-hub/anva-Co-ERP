import { errorMessage } from './permissions.js'

/** Message of the first failed Supabase result, or '' when every one loaded. */
export const loadErrorOf = (...results) => {
  const failed = results.find((r) => r?.error)
  return failed ? errorMessage(failed.error) : ''
}
