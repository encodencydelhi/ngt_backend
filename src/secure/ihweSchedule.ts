// Shared contract with the other IHWE client/server. Use UTC calendar days throughout.
const months = "january february march april may june july august september october november december".split(" ");
function day(value: string) {
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  const named = /^(\d{1,2}) ([a-z]+) (\d{4})$/.exec(value);
  if (!iso && !named) return NaN;
  const year = Number(iso?.[1] ?? named?.[3]);
  const month = iso ? Number(iso[2]) - 1 : months.findIndex(m => m === named?.[2] || m.slice(0, 3) === named?.[2]);
  const date = Number(iso?.[3] ?? named?.[1]);
  const time = Date.UTC(year, month, date);
  return year >= 2000 && month >= 0 && date > 0 && new Date(time).getUTCMonth() === month ? time : NaN;
}

/** Accept e.g. 19–21 August 2027, 30 Sep – 2 Oct 2028, or ISO dates separated by "to". */
export function ihweDates(input: unknown): string[] {
  if (typeof input !== "string" || input.length > 80) return [];
  const range = input.trim().toLowerCase().replace(/\s+/g, " ")
    .replace(/^(\d{1,2})\s*-\s*(?=\d{1,2} )/, "$1–").split(/\s*(?:–|—| to | - )\s*/);
  if (range.length > 2) return [];
  let first = range[0] ?? "";
  const last = range[1] ?? first;
  const suffix = /^\d{1,2} ([a-z]+) (\d{4})$/.exec(last);
  if (suffix && /^\d{1,2}$/.test(first)) first += " " + suffix[1];
  if (suffix && /^\d{1,2} [a-z]+$/.test(first)) first += " " + suffix[2];
  const start = day(first);
  const count = 1 + (day(last) - start) / 86400000;
  if (!Number.isInteger(count) || count < 1 || count > 31) return [];
  return Array.from({ length: count }, (_, i) => new Date(start + i * 86400000).toISOString().slice(0, 10));
}
