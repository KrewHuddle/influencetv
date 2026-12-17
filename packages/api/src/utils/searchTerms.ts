/** What someone typed, as one ILIKE pattern per word (% and _ taken literally). */
export function searchTerms(q: string): string[] {
  return q
    .slice(0, 80)
    .split(/[\s|]+/)
    .filter(Boolean)
    .slice(0, 8)
    .map((word) => `%${word.replace(/[\\%_]/g, "\\$&")}%`);
}
