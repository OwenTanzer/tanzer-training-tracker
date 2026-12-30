// Return only a coarse category and serialized length. Never retain the
// storage key, content, exception text, or a device-wide quota estimate.
export function deviceWriteFailure(error: unknown, length: number): string {
  const name = error instanceof DOMException ? error.name : '';
  const reason = name === 'QuotaExceededError' ? 'QuotaExceededError'
    : name === 'SecurityError' ? 'SecurityError' : 'Other write failure';
  const size = !length ? 'unknown size' : length < 1024 ? '<1K characters'
    : length < 1024 * 1024 ? '1K–1M characters' : '1M+ characters';
  return reason + ' · ' + size;
}
