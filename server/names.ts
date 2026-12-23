/** A staff name without titles, for matching lists typed by different people. */
export function plainName(name: string): string {
  const base = name.split(/,|\s(?=(?:S\.|M\.|B\.|A\.Md|BEEd|Gr\b|LPT))/)[0];
  const words = base.toLowerCase().match(/[a-z]+/g) ?? [];
  if (words[0] === 'dr') words.shift();
  return words.map((w) => (['m', 'muh', 'mhd', 'moh'].includes(w) ? 'muhammad' : w)).join(' ');
}

/** An SD class row carries two names: "A, S.Pd. & B, S.Pd.". */
export const namesInRow = (name: string) => name.split('&').map(plainName).filter(Boolean);
