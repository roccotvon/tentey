/**
 * The words the transcriber is told to expect (their name, what's on their plan), as xAI takes
 * them: up to 100 terms of up to 50 characters each. Sent whole or not at all: half a name
 * ("Coffee with Sio") teaches the transcriber a word nobody said.
 */

const MAX_TERMS = 100;
const MAX_TERM = 50;

/** A comma-separated hint, possibly longer than `limit` characters, as clean terms. */
export function keyterms(hint: string, limit: number): string[] {
  const pieces = hint.slice(0, limit).split(',');
  // The limit fell inside the last one.
  if (hint.length > limit) pieces.pop();
  const seen = new Set<string>();
  const out: string[] = [];
  for (const piece of pieces) {
    let term = piece.replace(/\s+/g, ' ').trim();
    if (term.length > MAX_TERM) {
      // Too long for one term: its first whole words still help.
      const cut = term.lastIndexOf(' ', MAX_TERM);
      term = cut > 0 ? term.slice(0, cut) : '';
    }
    const key = term.toLowerCase();
    if (term.length < 2 || seen.has(key)) continue;
    seen.add(key);
    out.push(term);
    if (out.length === MAX_TERMS) break;
  }
  return out;
}
