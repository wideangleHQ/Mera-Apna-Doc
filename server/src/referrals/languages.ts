/**
 * Patient-facing languages (LANG-01, REF-06). English is always available; doctors choose additional invitation
 * languages and patients choose their own. ISO 639-1 codes.
 * PENDING CLIENT CONFIRMATION: the SRS does not list the languages — this is the set of India's most widely
 * spoken scheduled languages, easy to change here.
 */
export const SUPPORTED_LANGUAGES = {
  en: 'English',
  hi: 'Hindi (हिन्दी)',
  bn: 'Bengali (বাংলা)',
  mr: 'Marathi (मराठी)',
  te: 'Telugu (తెలుగు)',
  ta: 'Tamil (தமிழ்)',
  gu: 'Gujarati (ગુજરાતી)',
  ur: 'Urdu (اردو)',
  kn: 'Kannada (ಕನ್ನಡ)',
  or: 'Odia (ଓଡ଼ିଆ)',
  ml: 'Malayalam (മലയാളം)',
  pa: 'Punjabi (ਪੰਜਾਬੀ)',
  as: 'Assamese (অসমীয়া)',
} as const;

export type LanguageCode = keyof typeof SUPPORTED_LANGUAGES;
export const LANGUAGE_CODES = Object.keys(SUPPORTED_LANGUAGES) as LanguageCode[];
export const DEFAULT_LANGUAGE: LanguageCode = 'en';

export const isLanguageCode = (v: unknown): v is LanguageCode =>
  typeof v === 'string' && Object.hasOwn(SUPPORTED_LANGUAGES, v);

/** English first, then the doctor's choices in a stable order, without duplicates. */
export function normaliseInvitationLanguages(extra: readonly string[]): LanguageCode[] {
  const chosen = new Set<LanguageCode>([DEFAULT_LANGUAGE]);
  for (const code of extra) if (isLanguageCode(code)) chosen.add(code);
  return LANGUAGE_CODES.filter((c) => chosen.has(c));
}

export const describeLanguages = (codes: readonly string[]) =>
  codes.filter(isLanguageCode).map((code) => ({ code, name: SUPPORTED_LANGUAGES[code] }));
