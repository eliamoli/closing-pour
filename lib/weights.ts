export const GRAMS_PER_OUNCE = 28.349523125;
export function ouncesFromGrams(grams: number): string {
  return String(Number((grams / GRAMS_PER_OUNCE).toFixed(3)));
}
export function gramsFromOunces(ounces: number): number {
  return Math.round(ounces * GRAMS_PER_OUNCE * 1000) / 1000;
}
// Preserve the original stored precision when a user accepts the displayed value.
export function confirmedGrams(input: string, original: number | null): number {
  if (original !== null && input.trim() !== '' && Number(input) === Number(ouncesFromGrams(original))) return original;
  return gramsFromOunces(Number(input));
}
