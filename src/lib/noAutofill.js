/**
 * Browser autofill ("Saved info") draws its own popup over our search fields and offers the
 * user's personal data, and CSS cannot restyle it. Turn it off for every input that does not set
 * its own autocomplete (the login form does).
 * Chromium ignores "off" on name/address/phone fields, so those get a token it has no saved data for.
 */
export function autocompleteFor(el) {
  if (el.hasAttribute('autocomplete') || el.type === 'password') return null
  return el.hasAttribute('list') ? 'off' : 'one-time-code'
}

const apply = (root) => {
  const fields = [...(root.querySelectorAll?.('input, textarea') || [])]
  if (root.matches?.('input, textarea')) fields.push(root)
  for (const el of fields) {
    const value = autocompleteFor(el)
    if (value) el.setAttribute('autocomplete', value)
  }
}

export function disableAutofill(root = document.body) {
  apply(root)
  new MutationObserver((records) => {
    for (const r of records) r.addedNodes.forEach(apply)
  }).observe(root, { childList: true, subtree: true })
}
