export const fmtNum = (n: number) => n.toLocaleString('th-TH');
export const fmtDate = (t: number | string) =>
  new Date(t).toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: 'numeric' });
export const fmtDateTime = (t: number) =>
  new Date(t).toLocaleString('th-TH', { day: 'numeric', month: 'short', year: '2-digit', hour: '2-digit', minute: '2-digit' });
export const fmtPct = (p: number) => (p * 100 >= 10 ? (p * 100).toFixed(1) : (p * 100).toFixed(2)).replace(/\.?0+$/, '') + '%';
/** yyyy-mm-ddThh:mm for <input type=datetime-local> */
export const toLocalInput = (t: number) => {
  const d = new Date(t - new Date(t).getTimezoneOffset() * 60000);
  return d.toISOString().slice(0, 16);
};
export const fromLocalInput = (s: string) => new Date(s).getTime();
