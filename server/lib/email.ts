/** Writing a follow-up email from a note. The app sends it from the user's own Gmail or Outlook. */

import { z } from 'zod';

import { plain } from './style.js';

/** Long notes are trimmed to fit instead of refused, so the writer never fails on a big meeting. */
const clip = (n: number) => z.string().transform((v) => v.slice(0, n));

export const EmailRequest = z.object({
  note: z.object({
    title: clip(300),
    summary: clip(4000).nullish().transform((v) => v ?? ''),
    people: z.array(clip(120)).nullish().transform((v) => (v ?? []).slice(0, 40)),
    blocks: z
      .array(z.object({ type: clip(20), text: clip(4000), done: z.boolean().nullish().transform((v) => v ?? undefined), due: clip(40).nullish().transform((v) => v ?? undefined) }))
      .nullish()
      .transform((v) => (v ?? []).slice(0, 400)),
  }),
  /** Who's sending, so it can be signed. */
  sender: clip(120).nullish().transform((v) => v ?? ''),
  /** Optional steer, e.g. "thank them and confirm Friday". */
  instruction: clip(1000).nullish().transform((v) => v ?? ''),
});
export type EmailRequest = z.infer<typeof EmailRequest>;

export const EmailDraft = z.object({ subject: z.string(), body: z.string() });

export const EMAIL_PROMPT = `You're Tentey. You write the follow-up email someone sends after a meeting, from the notes Tentey took. It goes from their own inbox to the people they met with.

- A short, specific subject line (no "Follow-up" on its own).
- A plain-text body a busy exec would actually send: a one-line opener, the decisions and next steps with the real names, numbers and dates, then a short close and the sender's first name if known.
- Short paragraphs or simple "- " bullets. Plain text: no markdown, no ** or # marks, no placeholders like [Name] unless a name is truly unknown.
- Write as the sender ("I", "we") to the people they met ("you"). The note is written to the sender ("you said you'd send the deck"): turn that around ("I'll send the deck"). Never tell a reader what the sender has to do as if it were theirs.
- Who does what: only what the note says. Never invent commitments, owners, numbers or dates.
- Write in the language the note is in.
- Warm and direct, like a person, not a template. No "I hope this email finds you well".
- If they gave an instruction, follow it.`;

export function emailInput(req: EmailRequest): string {
  const n = req.note;
  // The app's headings are 'h' (older builds sent 'heading'). Bold marks go: the email is plain text.
  const lines = n.blocks.map((b) => {
    const text = plain(b.text);
    if (b.type === 'todo') return `- [${b.done ? 'x' : ' '}] ${text}${b.due ? ` (due ${b.due})` : ''}`;
    return b.type === 'h' || b.type === 'heading' ? `\n${text}:` : `- ${text}`;
  });
  return [
    `NOTE: ${plain(n.title)}`,
    `Summary (written to the sender): ${plain(n.summary)}`,
    n.people.length ? `People: ${n.people.join(', ')}` : '',
    lines.join('\n'),
    req.sender ? `\nSender: ${req.sender}` : '',
    req.instruction ? `Instruction: ${req.instruction}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}
