export function formatCents(cents: number): string {
  return "$" + (cents / 100).toFixed(2);
}

export function parseDollars(dollars: string): number {
  const n = parseFloat(dollars);
  if (isNaN(n)) return 0;
  return Math.round(n * 100);
}
