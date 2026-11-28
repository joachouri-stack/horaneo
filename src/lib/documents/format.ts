/** Poids lisible d'un fichier (« 820 ko », « 1,4 Mo », « 2 Go »), dans la langue de la page. */
export function formatBytes(bytes: number, locale: string): string {
  const units = [
    { unit: "gigabyte", size: 1024 ** 3 },
    { unit: "megabyte", size: 1024 ** 2 },
    { unit: "kilobyte", size: 1024 },
  ] as const;
  const match = units.find((item) => bytes >= item.size) ?? units[2];
  const value = bytes / match.size;
  return new Intl.NumberFormat(locale, {
    style: "unit",
    unit: match.unit,
    unitDisplay: "short",
    maximumFractionDigits: value < 10 ? 1 : 0,
  }).format(value);
}
