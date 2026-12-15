/**
 * Skills: what a team can call with @name in chat or use on a note. Tentey, Recap and Draft are
 * built in; the gallery (skills/ in the repo, bundled into gallery.gen.ts) and the team's own skills
 * (team_skills) add more. A skill is just a name, a description and plain-English instructions.
 */

import { CORE_SKILLS, GALLERY } from './gallery.gen.js';
import { teamSkillRows } from './db.js';

export type Skill = { slug: string; name: string; description: string; icon: string; places: string[]; instructions: string };

export const SKILL_SLUG = /^[a-z0-9-]{1,32}$/;

/** A gallery skill by slug. */
export const gallerySkill = (slug: string): Skill | null => GALLERY.find((s) => s.slug === slug) ?? null;

/**
 * Every skill this team can call: the whole gallery (every team has it, nothing to install), with
 * the team's own skills added. A team's skill with a gallery skill's @name is their customized copy
 * and replaces it; Tentey, Recap and Draft can't be replaced (the database refuses those names).
 */
export async function teamSkills(teamId: string): Promise<Skill[]> {
  const rows = await teamSkillRows(teamId).catch(() => []);
  const own = new Map(rows.map((r) => [r.slug, { slug: r.slug, name: r.name, description: r.description, icon: r.icon, places: r.places, instructions: r.instructions }]));
  const gallery = GALLERY.map((g) => (!(CORE_SKILLS as readonly string[]).includes(g.slug) && own.get(g.slug)) || g);
  const fresh = [...own.values()].filter((s) => !GALLERY.some((g) => g.slug === s.slug));
  return [...gallery, ...fresh];
}

/** Skills that answer in chat, as one line each, so a skill knows who it can hand work to. */
export const roster = (skills: Skill[], except: string) =>
  skills
    .filter((s) => s.slug !== except && s.places.includes('chat'))
    .map((s) => `- @${s.slug} (${s.name}): ${s.description}`)
    .join('\n');

/** Icons a skill can have: the app draws exactly these (src/features/skills/icons.ts). */
export const SKILL_ICONS = [
  'sparkles', 'list-checks', 'mail', 'calendar-plus', 'square-check', 'sun', 'gavel', 'file-text', 'users',
  'target', 'lightbulb', 'megaphone', 'pen-line', 'search', 'briefcase', 'chart-line', 'heart-handshake', 'clipboard-list',
] as const;
