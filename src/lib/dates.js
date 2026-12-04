/** Local YYYY-MM-DD (toISOString would give the UTC date, which is yesterday before 07:00 in Thailand). */
export const localToday = () => new Date().toLocaleDateString('sv-SE')
