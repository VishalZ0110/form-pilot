// Field signature hashing (§6.4):
// fieldSignatureHash = sha256(domain + "|" + normalizedLabelText + "|" + type)
// normalizedLabelText = lowercased, trimmed, whitespace-collapsed.

export function normalizeLabel(label: string): string {
  return label.toLowerCase().replace(/\s+/g, " ").trim();
}

export async function sha256Hex(input: string): Promise<string> {
  const data = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export async function fieldSignatureHash(
  domain: string,
  labelText: string,
  type: string
): Promise<string> {
  const normalized = normalizeLabel(labelText);
  return sha256Hex(`${domain}|${normalized}|${type}`);
}
