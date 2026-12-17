/** Keep digits only, at most `max` of them. Use on change instead of maxLength so pasted dashes do not eat digits. */
export const digitsInput = (raw, max) => String(raw ?? '').replace(/\D/g, '').slice(0, max)
export const normalizeTaxIdInput = (raw) => digitsInput(raw, 13)
export const PHONE_DIGITS = 10
