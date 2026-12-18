// Checks the task-card rules and the tick queue on their own (no app, no server):
//   node --experimental-strip-types scripts/check-tasks.mjs
import assert from 'node:assert/strict';

import { dueIn, dueLabel, makeTask, taskText, tasksFromList } from '../src/lib/tasks.ts';
import { makeToggles } from '../src/lib/toggles.ts';

const now = new Date(2026, 11, 18, 10); // a Friday
const people = [
  { id: 'a', username: 'alex', name: 'Alex Kim' },
  { id: 's', username: 'sam_r', name: 'Sam Rivera' },
  { id: 'j', username: 'jo', name: '' },
];

// The Tasks agent's two shapes: a name on each line, and a name over its own bullets.
assert.deepEqual(tasksFromList('- **Alex**: send the deck by Friday\n- **Sam**: book the room tomorrow\n- @jo: draft the email by Mon\n- [ ] Order snacks\n- [x] Done already\n1. **Nobody**: fix wifi', people, now), [
  { title: 'Send the deck', assignee: 'a', due: '2026-12-18' },
  { title: 'Book the room', assignee: 's', due: '2026-12-19' },
  { title: 'Draft the email', assignee: 'j', due: '2026-12-21' },
  { title: 'Order snacks', assignee: null, due: null },
  { title: 'Fix wifi', assignee: null, due: null },
]);
assert.deepEqual(tasksFromList('**Alex**\n- Send the deck by Friday\n- Call the printer\nSam:\n- Book the room next week\n**No owner**\n- Order snacks\nSomeone should take these.\n- sat down with legal, follow up', people, now), [
  { title: 'Send the deck', assignee: 'a', due: '2026-12-18' },
  { title: 'Call the printer', assignee: 'a', due: null },
  { title: 'Book the room', assignee: 's', due: '2026-12-21' },
  { title: 'Order snacks', assignee: null, due: null },
  { title: 'Sat down with legal, follow up', assignee: null, due: null },
]);

// Days and words.
assert.equal(dueLabel('2026-12-18', now)?.text, 'Today');
assert.equal(dueLabel('2026-12-19', now)?.text, 'Tomorrow');
assert.equal(dueLabel('2026-12-22', now)?.text, 'Tuesday');
assert.equal(dueLabel('2026-12-25', now)?.text, 'Dec 25');
assert.equal(dueLabel('2026-12-10', now)?.late, true);
assert.equal(dueLabel('2026-02-30', now), null);
assert.equal(dueIn('sat down with Sam', now), null);
assert.equal(dueIn('due thurs', now), '2026-12-24');
assert.equal(taskText({ title: 'Send the deck', assignee: 'a', due: '2026-12-22' }, people[0], now), 'Task for @alex: Send the deck · Due Tuesday');
assert.equal(taskText({ title: 'Send the deck', assignee: null, due: null }, null, now), 'Task: Send the deck');
assert.deepEqual(makeTask({ title: '  **Send**  the\n deck ', assignee: '', due: 'nope' }), { type: 'task', title: 'Send the deck', assignee: null, due: null });
assert.throws(() => makeTask({ title: '  ', assignee: null, due: null }), /Say what needs doing/);
// 200 characters, never half an emoji.
const long = makeTask({ title: 'a'.repeat(199) + '😀😀', assignee: null, due: null }).title;
assert.equal(Array.from(long).length, 200);
assert.ok(!/[\uD800-\uDBFF]$/.test(long));

// The tick: bursts of taps against a slow, sometimes failing server end where the last tap left
// it (or, after a failure, where the server is), with one request at a time.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let seed = 42;
const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
for (let trial = 0; trial < 300; trial++) {
  const toggles = makeToggles();
  let server = false;
  let shown = false;
  let busy = 0;
  let calls = 0;
  const failAt = trial % 4 === 0 ? 1 + (trial % 3) : -1;
  const op = (to) => async () => {
    assert.equal(busy, 0, 'two requests at once');
    busy++;
    calls++;
    await sleep(rand() * 20);
    busy--;
    if (calls === failAt) throw new Error('offline');
    server = to;
  };
  const ops = { on: op(true), off: op(false), show: (on) => (shown = on) };
  const taps = 1 + (trial % 7);
  let failed = false;
  const all = [];
  for (let i = 0; i < taps; i++) {
    all.push(toggles.flip('m|✓', 'me', shown, ops).catch(() => void (failed = true)));
    await sleep(rand() * 10);
  }
  await Promise.all(all);
  assert.equal(shown, server, `trial ${trial}: shown and server differ`);
  if (!failed) assert.equal(server, taps % 2 === 1, `trial ${trial}: not where the last tap left it`);
}

console.log('task checks pass');
