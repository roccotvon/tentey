/**
 * Skills in the app: what a team can call with @name in chat, or use on a note. Every team has the
 * gallery (skills/ in the repo, bundled into gallery.gen.ts); teams add their own, and can save a
 * customized copy of a gallery skill under the same @name. Tentey, Recap and Draft can't be replaced.
 */

import { useEffect, useState } from 'react';
import { create } from 'zustand';

import { track } from '@/lib/analytics';
import { supabase } from '@/services/auth';

import { CORE_SKILLS, GALLERY, type GallerySkill } from './gallery.gen';

export type Place = 'chat' | 'notes';
export type Skill = GallerySkill & {
  /** Where it came from: the gallery as is, or the team's own (made here, or a customized copy). */
  own: boolean;
  /** Who made the team's own copy, to know who can edit it. */
  createdBy?: string | null;
};

export const isCore = (slug: string) => (CORE_SKILLS as readonly string[]).includes(slug);
const fromGallery = (g: GallerySkill): Skill => ({ ...g, own: false });

/**
 * Names of every skill seen, so a message from any agent shows its name even before its team loads.
 * A team's own skills are kept per team ("team:slug"): two teams can each have their own @brief.
 */
type Seen = { name: string; icon: string };
const names = create<{ bySlug: Record<string, Seen> }>(() => ({ bySlug: Object.fromEntries(GALLERY.map((g) => [g.slug, { name: g.name, icon: g.icon }])) }));
const titled = (slug: string) => slug.replace(/(^|-)(\w)/g, (_, dash: string, c: string) => `${dash ? ' ' : ''}${c.toUpperCase()}`);
const lookup = (all: Record<string, Seen>, slug: string, teamId?: string | null) => (teamId ? all[`${teamId}:${slug}`] : undefined) ?? all[slug];
export const skillName = (slug: string, teamId?: string | null) => lookup(names.getState().bySlug, slug, teamId)?.name ?? titled(slug);
/** A skill's name and icon by @name in a team, kept current as teams load. */
export const useSeenSkill = (slug: string, teamId?: string | null): Seen => names((s) => lookup(s.bySlug, slug, teamId)) ?? { name: titled(slug), icon: 'sparkles' };

type Row = { slug: string; name: string; description: string; instructions: string; icon: string; places: Place[]; created_by: string | null };

const cache = new Map<string, Skill[]>();
const merge = (teamId: string, rows: Row[]): Skill[] => {
  const own = new Map(rows.map((r) => [r.slug, { slug: r.slug, name: r.name, description: r.description, instructions: r.instructions, icon: r.icon, places: r.places, own: true, createdBy: r.created_by } as Skill]));
  const gallery = GALLERY.map((g) => (!isCore(g.slug) && own.get(g.slug)) || fromGallery(g));
  const fresh = [...own.values()].filter((s) => !GALLERY.some((g) => g.slug === s.slug));
  names.setState((st) => ({ bySlug: { ...st.bySlug, ...Object.fromEntries([...own.values()].map((s) => [`${teamId}:${s.slug}`, { name: s.name, icon: s.icon }])) } }));
  return [...gallery, ...fresh];
};

const GALLERY_ONLY = GALLERY.map(fromGallery);

/** A team's skills, kept live. Shows the gallery straight away and the team's own as they load. */
export function useSkills(teamId: string | null | undefined): Skill[] {
  const [skills, setSkills] = useState<Skill[]>(() => (teamId && cache.get(teamId)) || GALLERY_ONLY);
  useEffect(() => {
    if (!teamId) return;
    let live = true;
    setSkills(cache.get(teamId) ?? GALLERY_ONLY);
    const load = () =>
      void supabase
        .from('team_skills')
        .select('slug, name, description, instructions, icon, places, created_by')
        .eq('team_id', teamId)
        .order('created_at')
        .then(({ data, error }) => {
          // Before the skills upgrade the table isn't there: the gallery is all there is.
          if (!live || error) return;
          const next = merge(teamId, (data ?? []) as Row[]);
          cache.set(teamId, next);
          setSkills(next);
        });
    load();
    const channel = supabase
      .channel(`skills:${teamId}:${Math.random().toString(36).slice(2, 8)}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'team_skills', filter: `team_id=eq.${teamId}` }, load)
      .subscribe();
    return () => {
      live = false;
      void supabase.removeChannel(channel);
    };
  }, [teamId]);
  return skills;
}

/** A short @name from a skill's name: "Weekly update" → "weekly-update". Never empty. */
export const slugFor = (name: string) =>
  name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32) || 'skill';

export type SkillDraft = { name: string; description: string; instructions: string; icon: string; places: Place[] };

/** Saves a team's skill: new, edited, or a customized copy of a gallery skill under its @name. */
export async function saveSkill(teamId: string, slug: string, d: SkillDraft, existing: boolean): Promise<void> {
  if (!existing && isCore(slug)) throw new Error(`@${slug} is one of Tentey’s own. Pick another name.`);
  const fields = { name: d.name.trim(), description: d.description.trim().slice(0, 200), instructions: d.instructions.trim(), icon: d.icon, places: d.places };
  const { data, error } = existing
    ? await supabase.from('team_skills').update({ ...fields, updated_at: new Date().toISOString() }).eq('team_id', teamId).eq('slug', slug).select('slug')
    : await supabase.from('team_skills').insert({ team_id: teamId, slug, ...fields, source: GALLERY.some((g) => g.slug === slug) ? 'gallery' : 'custom' }).select('slug');
  if (error) throw new Error(error.code === '23505' ? `This team already has @${slug}. Pick another name.` : error.message);
  // The database says nothing when the rules leave no row to change: only the maker or the owner can.
  if (!data?.length) throw new Error('Only the person who made this skill, or the team’s owner, can change it.');
  cache.delete(teamId);
  track(existing ? 'skill_edited' : 'skill_made', { slug });
}

/** Removes a team's own skill (a customized gallery skill goes back to the gallery's version). */
export async function removeSkill(teamId: string, slug: string): Promise<void> {
  const { data, error } = await supabase.from('team_skills').delete().eq('team_id', teamId).eq('slug', slug).select('slug');
  if (error) throw new Error(error.message);
  if (!data?.length) throw new Error('Only the person who made this skill, or the team’s owner, can remove it.');
  cache.delete(teamId);
}

/** Which skill a message calls by typing @name, if any (the first the team has). */
export function calledSkill(body: string, skills: Skill[]): Skill | null {
  // "@recap.joe" is someone's username, not @recap (same rule as the server).
  for (const m of body.toLowerCase().matchAll(/(?:^|\s)@([a-z0-9-]{1,32})(?=$|[\s,!?;:)]|\.(?:\s|$))/g)) {
    const s = skills.find((k) => k.slug === m[1] && k.places.includes('chat'));
    if (s) return s;
  }
  return null;
}
