// Quote every field according to CSV rules, and mark formula-like values as text
// for human spreadsheet exports. CSV does not carry an explicit cell type;
// spreadsheet applications may drop escape markers if a file is re-saved.
export function csvValue(value: unknown): string {
  const text = value == null ? '' : typeof value === 'string' ? value : JSON.stringify(value);
  const trimmed = text.trimStart();
  const leadingWhitespace = text.slice(0, text.length - trimmed.length);
  const controlPrefix = ['\t', '\r', '\n', '\0'].some(
    (character) => trimmed.startsWith(character) || leadingWhitespace.includes(character),
  );
  const formulaPrefix = /^[=+\-@＝＋－＠]/u.test(trimmed);
  const safe = controlPrefix || formulaPrefix ? `'${text}` : text;
  return `"${safe.replace(/"/g, '""')}"`;
}
