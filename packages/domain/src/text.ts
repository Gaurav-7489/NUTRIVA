const ARABIC_MARKS = /[\u0610-\u061A\u064B-\u065F\u0670\u0640]/g;
const LATIN_MARKS = /[\u0300-\u036F]/g;
const ARABIC_FOLDS: ReadonlyArray<readonly [RegExp, string]> = [
  [/[أإآٱ]/g, 'ا'],
  [/ى/g, 'ي'],
  [/ة/g, 'ه'],
  [/ؤ/g, 'و'],
  [/ئ/g, 'ي'],
];

/** A private-use character that holds a decimal point's place while punctuation is removed. */
const DECIMAL_POINT = '\uE000';

/** Arabic-Indic (٠-٩) and Persian (۰-۹) digits become ASCII so numbers parse the same way. */
function foldDigits(text: string): string {
  return text
    .replace(/[\u0660-\u0669]/g, (digit) => String(digit.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (digit) => String(digit.charCodeAt(0) - 0x06f0))
    .replaceAll('٫', '.')
    .replaceAll('٬', ',');
}

/**
 * Folds case, accents, Arabic letter variants and punctuation so that text typed by people
 * matches text stored in the catalogue. Decimal points between digits survive.
 */
export function normaliseText(input: string): string {
  let text = foldDigits(input).normalize('NFKC').toLowerCase();
  // Letters fold before decomposition, which would split a composed أ into ا plus a mark.
  for (const [pattern, replacement] of ARABIC_FOLDS) text = text.replace(pattern, replacement);
  return text
    .normalize('NFD')
    .replace(LATIN_MARKS, '')
    .replace(ARABIC_MARKS, '')
    .normalize('NFC')
    .replace(/(\d),(?=\d{3}(?!\d))/g, '$1')
    .replace(/(\d)[.,](?=\d)/g, `$1${DECIMAL_POINT}`)
    .replace(/[^\p{L}\p{N}\uE000<>]+/gu, ' ')
    .replaceAll(DECIMAL_POINT, '.')
    .trim();
}

/** Other ways to write a word that the catalogue spells differently. */
const SPELLINGS: Readonly<Record<string, string>> = {
  yogurt: 'yoghurt',
  yoghourt: 'yoghurt',
  zatar: 'zaatar',
  hommus: 'hummus',
  fiber: 'fibre',
};

/** Drops an attached Arabic article and a plain English plural, the two commonest mismatches. */
function foldToken(token: string): string {
  const arabic = /^(?:و|ف)?(?:بال|لل|ال)(\p{L}{3,})$/u.exec(token);
  if (arabic?.[1]) return arabic[1];
  const isPlural = /^[a-z]{4,}$/.test(token) && token.endsWith('s') && !/(?:ss|us|is)$/.test(token);
  const singular = isPlural ? token.slice(0, -1) : token;
  return SPELLINGS[singular] ?? singular;
}

/**
 * The single definition of a searchable word. Catalogue text and customer queries both pass
 * through it, so a word always folds the same way on each side of a match.
 */
export function searchTokens(input: string): string[] {
  return normaliseText(input)
    .replace(/(\d)(?=\p{L})/gu, '$1 ')
    .replace(/([<>])/g, ' $1 ')
    .split(/\s+/)
    .filter(Boolean)
    .map(foldToken);
}

/** What is stored for a product so that queries folded by `searchTokens` find it. */
export function searchDocument(parts: ReadonlyArray<string | null>): string {
  return [...new Set(searchTokens(parts.filter(Boolean).join(' ')))].join(' ');
}

export function slugify(input: string): string {
  return normaliseText(input)
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}
