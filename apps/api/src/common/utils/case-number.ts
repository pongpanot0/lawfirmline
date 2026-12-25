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
