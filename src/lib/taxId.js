export const normalizeTaxIdInput = (raw) => String(raw ?? '').replace(/\D/g, '').slice(0, 13)
