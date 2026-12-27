let standard: Intl.NumberFormat | undefined;
let scientific: Intl.NumberFormat | undefined;
let measurement: Intl.NumberFormat | undefined;

// Spanish uses plain decimal digits for these integers in both display formats.
function isPlainInteger(value: number): boolean {
  return Number.isInteger(value) && Math.abs(value) < 1000 && !Object.is(value, -0);
}

export function formatMapNumber(value: number): string {
  if (isPlainInteger(value)) return String(value);
  measurement ??= new Intl.NumberFormat('es', {maximumFractionDigits: 2});
  return measurement.format(value);
}

export function formatLegendNumber(value: number): string {
  if (isPlainInteger(value)) return String(value);
  const magnitude = Math.abs(value);
  if (magnitude >= 1e6 || (magnitude > 0 && magnitude < 1e-4)) {
    scientific ??= new Intl.NumberFormat('es', {maximumSignificantDigits: 6, notation: 'scientific'});
    return scientific.format(value);
  }
  standard ??= new Intl.NumberFormat('es', {maximumSignificantDigits: 6});
  return standard.format(value);
}
