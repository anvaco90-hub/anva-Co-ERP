/** Local YYYY-MM-DD (toISOString would give the UTC date, which is yesterday before 07:00 in Thailand). */
export const localYmd = (d) => d.toLocaleDateString('sv-SE')
export const localToday = () => localYmd(new Date())
