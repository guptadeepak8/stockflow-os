export interface ShopifySelectedOption {
  name: string;
  value: string;
}

export interface NormalizedApparelAttributes {
  rawSize: string | null;
  normalizedSize: string | null;
  rawColour: string | null;
  normalizedColour: string | null;
}

const SIZE_OPTION_NAMES = new Set(["size", "sizes", "apparel size", "waist"]);
const COLOUR_OPTION_NAMES = new Set(["color", "colour", "shade", "hue"]);

const SIZE_ALIASES: Record<string, string> = {
  "EXTRA SMALL": "XS",
  "X-SMALL": "XS",
  XSMALL: "XS",
  SMALL: "S",
  SM: "S",
  MEDIUM: "M",
  MED: "M",
  LARGE: "L",
  LG: "L",
  "EXTRA LARGE": "XL",
  "X-LARGE": "XL",
  XLARGE: "XL",
  XXL: "2XL",
  "2X": "2XL",
  "XX-LARGE": "2XL",
  XXXL: "3XL",
  "3X": "3XL",
  "ONE SIZE": "OS",
  OSFA: "OS",
};

/**
 * Normalizes an apparel size token while preserving numeric sizes (e.g. "32", "10.5").
 */
export function normalizeSizeValue(raw: string | null | undefined): string | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;

  const upper = trimmed.toUpperCase().replace(/\s+/g, " ");
  return SIZE_ALIASES[upper] ?? upper;
}

/**
 * Normalizes a colour label to trimmed title-friendly uppercase/canonical form.
 */
export function normalizeColourValue(raw: string | null | undefined): string | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;

  return trimmed.replace(/\s+/g, " ").toLowerCase();
}

/**
 * Extracts and normalizes size and colour from Shopify variant `selectedOptions`
 * while preserving the raw merchant values.
 */
export function normalizeApparelOptions(
  selectedOptions: readonly ShopifySelectedOption[],
): NormalizedApparelAttributes {
  let rawSize: string | null = null;
  let rawColour: string | null = null;

  for (const option of selectedOptions) {
    const optionName = option.name.trim().toLowerCase();
    if (!rawSize && SIZE_OPTION_NAMES.has(optionName)) {
      rawSize = option.value.trim() || null;
    } else if (!rawColour && COLOUR_OPTION_NAMES.has(optionName)) {
      rawColour = option.value.trim() || null;
    }
  }

  return {
    rawSize,
    normalizedSize: normalizeSizeValue(rawSize),
    rawColour,
    normalizedColour: normalizeColourValue(rawColour),
  };
}
