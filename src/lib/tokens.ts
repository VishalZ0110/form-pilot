// Tier-2 token system (§5).
// Builds a token map from the current profile so sensitive values are referenced
// by placeholder tokens ({{TIER2_*}}) in LLM I/O, then resolves tokens back to
// real values locally before any DOM write.

import type { Profile } from "../types";

export interface TokenMap {
  tokenToValue: Map<string, string>;
  descriptions: Array<{ token: string; description: string }>;
}

function slugify(label: string): string {
  return (
    label
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 40) || "FIELD"
  );
}

function isTokenString(value: string): boolean {
  const trimmed = value.trim();
  return trimmed.startsWith("{{TIER2_") && trimmed.endsWith("}}");
}

export function buildTokenMap(profile: Profile): TokenMap {
  const tokenToValue = new Map<string, string>();
  const descriptions: Array<{ token: string; description: string }> = [];

  const add = (token: string, value: string | undefined, description: string) => {
    if (!value) return;
    const trimmed = value.trim();
    if (!trimmed) return;
    tokenToValue.set(`{{${token}}}`, trimmed);
    descriptions.push({ token: `{{${token}}}`, description });
  };

  const t2 = profile.tier2;
  add("TIER2_FIRSTNAME", t2.firstName, "first name");
  add("TIER2_MIDDLENAME", t2.middleName, "middle name");
  add("TIER2_LASTNAME", t2.lastName, "last name");
  add("TIER2_FULLNAME", t2.fullName || `${t2.firstName} ${t2.lastName}`.trim(), "full name");
  add("TIER2_EMAIL", t2.email, "email address");
  add("TIER2_PHONE", t2.phone, "phone number");
  add("TIER2_CURRENT_CTC", t2.currentCTC, "current CTC/compensation");
  add("TIER2_EXPECTED_CTC", t2.expectedCTC, "expected CTC/compensation");
  add("TIER2_ADDRESS_LINE1", t2.address.line1, "address line 1");
  add("TIER2_ADDRESS_LINE2", t2.address.line2, "address line 2");
  add("TIER2_ADDRESS_CITY", t2.address.city, "address city");
  add("TIER2_ADDRESS_STATE", t2.address.state, "address state");
  add("TIER2_ADDRESS_ZIP", t2.address.zip, "address zip/postal code");
  add("TIER2_ADDRESS_COUNTRY", t2.address.country, "address country");

  t2.governmentIds.forEach((id, i) => {
    add(`TIER2_GOV_ID_${i}_${slugify(id.label)}`, id.value, `government ID: ${id.label}`);
  });
  (t2.bankDetails ?? []).forEach((bank, i) => {
    add(`TIER2_BANK_${i}_${slugify(bank.label)}`, bank.value, `bank detail: ${bank.label}`);
  });

  for (const cf of profile.customFields) {
    if (cf.tier !== 2) continue;
    add(`TIER2_CUSTOM_${slugify(cf.label)}`, cf.value, `custom field: ${cf.label}`);
  }

  return { tokenToValue, descriptions };
}

export function isToken(value: string): boolean {
  return isTokenString(value);
}

// Returns the real value for a token string, or the original value if it is not a token.
export function resolveToken(value: string | null, map: TokenMap): string | null {
  if (value == null) return null;
  if (isTokenString(value)) {
    return map.tokenToValue.get(value.trim()) ?? null;
  }
  return value;
}

export function tokenListForPrompt(map: TokenMap): string {
  return map.descriptions.map((d) => `${d.token}: ${d.description}`).join("\n");
}
