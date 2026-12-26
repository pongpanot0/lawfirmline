export function arabicDigits(value: string): string {
  return value.replace(/[๐-๙]/g, digit => String(digit.charCodeAt(0) - 0x0e50));
}

export function normalizeCaseNumber(value: string): string {
  return arabicDigits(value).replace(/[\s.]/g, '').toUpperCase();
}

export function sameCaseNumber(a?: string | null, b?: string | null): boolean {
  if (!a || !b) return false;
  const number = normalizeCaseNumber(a);
  // Never match a fragment, an empty field or two identical OCR errors.
  return /^[\p{L}\p{M}]+\d+\/(?:\d{2}|\d{4})$/u.test(number) && number === normalizeCaseNumber(b);
}

/**
 * Query conditions for rows that may hold this number as typed, in either digit script.
 * Narrows only: compare the rows with sameCaseNumber. Empty (matches nothing) for an incomplete number.
 */
export function mayHoldCaseNumber(column: 'blackCaseNumber' | 'redCaseNumber', value?: string | null) {
  if (!value || !sameCaseNumber(value, value)) return [];
  const digits = normalizeCaseNumber(value).match(/\d+/g)!;
  const thai = digits.map(group => group.replace(/\d/g, d => String.fromCharCode(0x0e50 + Number(d))));
  return [digits, thai].map(groups => ({ AND: groups.map(contains => ({ [column]: { contains } })) }));
}
