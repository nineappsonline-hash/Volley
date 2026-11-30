/** Compact, reversible and collision-free public game links.
 * A UUID encodes to 22 URL-safe base64 characters; the canonical URL stays /games/[id].
 * This does not grant access to private games.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function gameShortCode(id: string): string | null {
  if (!UUID.test(id)) return null;
  const hex = id.replace(/-/g, "");
  let bytes = "";
  for (let i = 0; i < hex.length; i += 2) bytes += String.fromCharCode(parseInt(hex.slice(i, i + 2), 16));
  return btoa(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
export function gameIdFromShortCode(code: string): string | null {
  if (!/^[A-Za-z0-9_-]{22}$/.test(code)) return null;
  try {
    const binary = atob(code.replace(/-/g, "+").replace(/_/g, "/") + "==");
    if (binary.length !== 16) return null;
    const hex = Array.from(binary, c => c.charCodeAt(0).toString(16).padStart(2, "0")).join("");
    const id = [hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join("-");
    return gameShortCode(id) === code ? id : null;
  } catch { return null; }
}
export function publicGameShortPath(id: string): string {
  const code = gameShortCode(id);
  return code ? `/g/${code}` : `/games/${encodeURIComponent(id)}`;
}
