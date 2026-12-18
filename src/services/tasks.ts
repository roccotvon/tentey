import { track } from '@/lib/analytics';
import { makeTask, taskText, type NewTask, type TaskPerson } from '@/lib/tasks';

import { supabase } from './auth';
import { notifyTeam } from './cloud';

/** The database refused it on its rules (not a dropped connection). */
const refused = (e: { code?: string; message?: string }) => e.code === '42501' || /row-level security/i.test(e.message ?? '');

/**
 * Posts a task into a chat (a channel of a team, or a DM; channelId null is General) and tells the
 * others' phones. `people` is who's in the chat, for the @username in its words.
 */
export async function postTask(teamId: string, channelId: string | null, input: NewTask, people: TaskPerson[]): Promise<string> {
  const card = makeTask(input);
  const who = card.assignee ? (people.find((p) => p.id === card.assignee) ?? null) : null;
  const row = { team_id: teamId, body: taskText(card, who), card, reply_to: null, ...(channelId ? { channel_id: channelId } : {}) };
  const { data, error } = await supabase.from('team_messages').insert(row).select('id').single();
  if (error || !data) {
    // The database's own words for its limits ("You're sending messages very fast…") read fine.
    if (error && /row-level security/i.test(error.message)) throw new Error('Tasks aren’t switched on for this chat yet.');
    if (error && refused(error) && error.message) throw new Error(error.message);
    throw new Error(/network|fetch|offline|timed? ?out/i.test(error?.message ?? '') ? 'You’re offline, so the task wasn’t added.' : 'Couldn’t add the task. Try again.');
  }
  notifyTeam(teamId, data.id as string);
  track('task_added', { assigned: Boolean(card.assignee), due: Boolean(card.due) });
  return data.id as string;
}

/**
 * Posts several tasks in order, skipping any whose title is already a task here (`existing`), so a
 * second tap, or a teammate tapping too, doesn't double them. Stops at the first that fails and
 * says how far it got.
 */
export async function postTasks(teamId: string, channelId: string | null, list: NewTask[], people: TaskPerson[], existing: Set<string>): Promise<{ added: number; skipped: number }> {
  let added = 0;
  let skipped = 0;
  for (const t of list) {
    const key = makeTask(t).title.toLowerCase();
    if (existing.has(key)) {
      skipped += 1;
      continue;
    }
    try {
      await postTask(teamId, channelId, t, people);
    } catch (e) {
      const why = e instanceof Error ? e.message : 'Couldn’t add the task.';
      // The database allows 20 messages a minute each: a long list can run into it.
      const fast = /very fast/i.test(why);
      if (!added) throw new Error(fast ? 'Too many at once. Try again in a minute.' : why);
      throw new Error(`Added ${added} of ${list.length - skipped}. ${fast ? 'Tap again shortly.' : why}`);
    }
    existing.add(key);
    added += 1;
  }
  return { added, skipped };
}
