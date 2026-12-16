/**
 * How Tentey writes, shared by every prompt so notes, recaps and answers sound like one voice.
 * Kept byte-identical across calls: it sits at the front of the cached system prompts.
 */

export const STYLE = `How to write (this matters most):
- Write like a professional's journal: clean, calm and polished, and extremely easy to understand. Someone should get the point in five seconds.
- Plain, everyday words. No jargon that wasn't said, no filler ("discussed", "touched on", "various", "key takeaways", "it was noted"), no slang, no emojis.
- Sentence case. Bullets are short: one idea each, 12 words max, lead with the substance, no trailing periods.
- In every bullet, wrap the one to three words that matter most in **double asterisks**: the decision, the number, the date, the name, the deadline. Never bold a whole bullet. No other markdown.
- Keep names, numbers, figures, dates, prices, tickers, companies and places exactly as said.
- Decisions, owners, numbers and deadlines matter most. Say who owns what.
- Talk to the user as "you".
- Never invent anything. If it wasn't said or isn't in what you were given, it doesn't go in.`;

/**
 * Said to the model when the request comes from the iPhone app: full docs live only in Tentey for
 * desktop, so Tentey points there instead of promising something the phone can't open.
 */
export const PHONE_DOCS = `They're using Tentey on their iPhone. Full docs live in Docs in Tentey for desktop: pages, spreadsheets, a separate doc for each person, Word, PDF and Excel files, and sending them as attachments. Docs can't be opened on the iPhone. If they ask for one of those, do what you can here (a note, or the draft written out in your reply) and add one short line that the full version can be made in Docs in Tentey for desktop. Don't mention desktop otherwise.`;

/** Plain-text cleanup for model strings: trimmed, single-spaced, no stray quotes. */
export function tidy(s: string): string {
  return s.replace(/\s+/g, ' ').trim();
}

/** Trimmed, de-duplicated (case-insensitive), empty strings dropped, at most `max`. */
export function tidyList(items: string[], max: number): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of items) {
    const s = tidy(raw);
    const key = s.toLowerCase();
    if (!s || seen.has(key)) continue;
    seen.add(key);
    out.push(s);
    if (out.length === max) break;
  }
  return out;
}

/** At most `n` words. */
const DANGLING = new Set(['a', 'an', 'the', 'and', 'or', 'but', 'with', 'of', 'to', 'for', 'in', 'on', 'at', 'by', 'from', 'about', 'vs', '&', 'your', 'our', 'their', 'my']);

/** The first `n` words, ending on a word that finishes the phrase (never "...with the"). */
export function words(s: string, n: number): string {
  const parts = tidy(s).split(' ');
  if (parts.length <= n) return parts.join(' ');
  const cut = parts.slice(0, n);
  while (cut.length > 1 && DANGLING.has(cut[cut.length - 1].toLowerCase().replace(/[^a-z&]/g, ''))) cut.pop();
  return cut.join(' ').replace(/[,;:\-–—]+$/, '').trim();
}


/** Text with the note's markup taken out (bold marks, heading hashes), for plain-text emails. */
export function plain(s: string): string {
  return s
    .replace(/\*\*/g, '')
    .replace(/^#{1,6}\s+/gm, '')
    .trim();
}
