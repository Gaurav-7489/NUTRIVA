import { NUTRIENT_UNIT, NUTRIENTS, type Nutrient } from '@nutriva/domain';
import type { LabelContent } from './sample-label.ts';

const NAMES: Record<Nutrient, string> = {
  protein: 'Protein',
  energy: 'Energy',
  fat: 'Fat',
  saturated_fat: 'of which saturates',
  carbohydrate: 'Carbohydrate',
  sugars: 'of which sugars',
  fibre: 'Fibre',
  salt: 'Salt',
};
const PRINT_ORDER: readonly Nutrient[] = [
  'energy',
  'fat',
  'saturated_fat',
  'carbohydrate',
  'sugars',
  'fibre',
  'protein',
  'salt',
];

const escapeXml = (text: string) => text.replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`);

function wrapWords(text: string, width: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(' ')) {
    if (line && `${line} ${word}`.length > width) {
      lines.push(line);
      line = word;
    } else {
      line = line ? `${line} ${word}` : word;
    }
  }
  return line ? [...lines, line] : lines;
}

/** Draws the printed facts, so the image a reviewer compares against always matches the fixture. */
export function renderLabelImage(label: LabelContent): string {
  const declared = (kind: string) =>
    label.allergens
      .filter((entry) => entry.declaration === kind)
      .map((entry) => entry.allergen.replace('_', ' '));
  const contains = declared('contains');
  const mayContain = declared('may_contain');
  const basis = { per_serving: 'Per serving', per_100g: 'Per 100 g', per_100ml: 'Per 100 ml' }[label.basis];
  const serving = label.serving
    ? `Serving ${label.serving.size} ${label.serving.unit}`
    : 'Serving size not stated';

  const parts: string[] = [];
  let y = 46;
  const text = (x: number, content: string, size: number, extra = '') =>
    parts.push(`<text x="${x}" y="${y}" font-size="${size}" ${extra}>${escapeXml(content)}</text>`);
  const rule = (offset: number) =>
    parts.push(`<line x1="32" x2="488" y1="${y + offset}" y2="${y + offset}"/>`);

  text(32, label.brandName.toUpperCase(), 13, 'letter-spacing="2"');
  y += 30;
  text(32, label.productName, 23, 'font-weight="700"');
  y += 24;
  text(32, [label.option, `${label.pack.quantity} ${label.pack.unit}`].filter(Boolean).join(' · '), 15);
  y += 34;
  text(32, 'NUTRITION INFORMATION', 13, 'font-weight="700"');
  text(488, `${basis} · ${serving}`, 12, 'text-anchor="end"');
  rule(10);
  for (const nutrient of PRINT_ORDER) {
    const value = label.nutrition[nutrient];
    // A nutrient the label leaves out is left out of the drawing too.
    if (value === undefined || value === null) continue;
    y += 30;
    text(nutrient === 'saturated_fat' || nutrient === 'sugars' ? 48 : 32, NAMES[nutrient], 15);
    text(488, `${value} ${NUTRIENT_UNIT[nutrient]}`, 15, 'text-anchor="end" font-weight="600"');
    rule(10);
  }
  y += 42;
  for (const line of wrapWords(`Ingredients: ${label.ingredients.join(', ')}.`, 64)) {
    text(32, line, 13);
    y += 19;
  }
  y += 8;
  if (contains.length > 0) {
    text(32, `Contains: ${contains.join(', ')}.`, 13, 'font-weight="700"');
    y += 19;
  }
  if (mayContain.length > 0) {
    text(32, `May contain: ${mayContain.join(', ')}.`, 13);
    y += 19;
  }
  y += 8;
  const storage = {
    ambient: 'Store in a cool, dry place.',
    chilled: 'Keep refrigerated at 0–5 °C.',
    frozen: 'Keep frozen at −18 °C.',
  };
  text(32, storage[label.storage], 13);
  if (label.gtin) {
    y += 19;
    text(32, `Barcode ${label.gtin}`, 13);
  }
  y += 34;
  text(32, 'FICTIONAL SAMPLE LABEL · NOT A REAL PRODUCT', 11, 'letter-spacing="1" fill="#8a3b12"');

  const height = y + 28;
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 520 ${height}" width="520" height="${height}" role="img"`,
    ` aria-label="${escapeXml(`Fictional nutrition label for ${label.productName}`)}">`,
    `<rect width="520" height="${height}" fill="#fffdf7"/><rect x="12" y="12" width="496" height="${height - 24}" fill="none" stroke="#1f2a24"/>`,
    `<g font-family="Helvetica, Arial, sans-serif" fill="#1f2a24" stroke-width="1"><g stroke="none">${parts.filter((part) => part.startsWith('<text')).join('')}</g>`,
    `<g stroke="#b9bfb6">${parts.filter((part) => part.startsWith('<line')).join('')}</g></g></svg>`,
  ].join('');
}

/** Guards the drawing order against a nutrient being added to the vocabulary and forgotten here. */
export const PRINTED_NUTRIENTS = NUTRIENTS.filter((nutrient) => PRINT_ORDER.includes(nutrient));
