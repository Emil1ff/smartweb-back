const CHARACTER_MAP: Record<string, string> = {
  ə: 'e',
  ı: 'i',
  ö: 'o',
  ü: 'u',
  ş: 's',
  ç: 'c',
  ğ: 'g',
};

function normalizePart(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[əıöüşçğ]/g, (character) => CHARACTER_MAP[character])
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]/g, '');
}

export function buildGoogleUsernameBase(input: {
  email: string;
  firstName?: string;
  lastName?: string;
}): string {
  const nameBase = normalizePart(
    `${input.firstName ?? ''}${input.lastName ?? ''}`,
  );
  const emailBase = normalizePart(input.email.split('@')[0] ?? '');
  const base = nameBase.length >= 3 ? nameBase : emailBase;
  return (base.length >= 3 ? base : `user${base}`).slice(0, 24);
}

export function isLegacyGoogleUsername(username: string): boolean {
  return /^google_[a-f0-9]{20}$/i.test(username);
}
