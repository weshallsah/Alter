/** "0x1234567890abcdef1234567890abcdef12345678" -> "0x1234…5678"; anything shorter is left alone. */
export function shortAddress(id: string): string {
  return id.startsWith("0x") && id.length > 14 ? `${id.slice(0, 6)}…${id.slice(-4)}` : id;
}

export const isAddress = (text: string) => /^0x[0-9a-fA-F]{40}$/.test(text.trim());
