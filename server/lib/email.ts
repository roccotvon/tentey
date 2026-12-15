/** Writing a follow-up email from a note. The app sends it from the user's own Gmail or Outlook. */

import { z } from 'zod';

import { STYLE } from './style.js';

export const EmailRequest = z.object({
  note: z.object({
    title: z.string().max(300),
    summary: z.string().max(4000).default(''),
    people: z.array(z.string().max(120)).max(40).default([]),
    blocks: z.array(z.object({ type: z.string().max(20), text: z.string().max(4000), done: z.boolean().optional(), due: z.string().max(40).nullish().transform((v) => v ?? undefined) })).max(400).default([]),
  }),
  /** Who's sending, so it can be signed. */
  sender: z.string().max(120).default(''),
  /** Optional steer, e.g. "thank them and confirm Friday". */
  instruction: z.string().max(1000).default(''),
});
export type EmailRequest = z.infer<typeof EmailRequest>;

export const EmailDraft = z.object({ subject: z.string(), body: z.string() });

export const EMAIL_PROMPT = `You're Tentey. You write the follow-up email someone sends after a meeting, from the notes Tentey took. It goes from their own inbox to the people they met with.

- A short, specific subject line (no "Follow-up" on its own).
- A plain-text body a busy exec would actually send: a one-line opener, the decisions and next steps with the real names, numbers and dates, then a short close and the sender's first name if known.
- Short paragraphs or simple "- " bullets. No markdown, no bold, no placeholders like [Name] unless a name is truly unknown.
- Only what's in the note. Never invent commitments, numbers or dates.
- If they gave an instruction, follow it.

${STYLE}`;

export function emailInput(req: EmailRequest): string {
  const n = req.note;
  const lines = n.blocks.map((b) => (b.type === 'todo' ? `- [${b.done ? 'x' : ' '}] ${b.text}${b.due ? ` (due ${b.due})` : ''}` : b.type === 'heading' ? `## ${b.text}` : `- ${b.text}`));
  return [
    `NOTE: ${n.title}`,
    `Summary: ${n.summary}`,
    n.people.length ? `People: ${n.people.join(', ')}` : '',
    lines.join('\n'),
    req.sender ? `\nSender: ${req.sender}` : '',
    req.instruction ? `Instruction: ${req.instruction}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}
