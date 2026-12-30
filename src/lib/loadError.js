import { errorMessage } from './permissions.js'

/** A promise that throws, as a { data, error } result: the page still opens and can show the error. */
export const asResult = (promise) => promise.then((data) => ({ data, error: null }), (error) => ({ data: [], error }))

/** Message of the first failed Supabase result, or '' when every one loaded. */
export const loadErrorOf = (...results) => {
  const failed = results.find((r) => r?.error)
  return failed ? errorMessage(failed.error) : ''
}
