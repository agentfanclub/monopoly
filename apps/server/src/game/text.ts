export const nowIso = (): string => new Date().toISOString();

export const sanitizeName = (raw: unknown): string => (
  typeof raw === 'string'
    ? raw.replace(/[<>&"'`]/g, '').replace(/\s+/g, ' ').trim().slice(0, 28)
    : ''
);

export const sanitizeText = (raw: unknown, maxLen = 400): string => (
  typeof raw === 'string'
    ? raw.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim().slice(0, maxLen)
    : ''
);

export const escapeHtml = (raw: string): string => raw
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&#039;');

export const shuffle = <T>(items: readonly T[], rng: () => number = Math.random): T[] => {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
};
