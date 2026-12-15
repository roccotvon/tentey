# Skills

A skill is something your team can call in Tentey: type `@` and its name in a chat, or use it on a
note. Tentey comes with a few, and anyone can write more.

Every skill is one folder with one file, `SKILL.md`: a few lines about the skill at the top, then
what it should do, written in plain English, like you'd explain it to a new teammate.

```markdown
---
name: Standup
description: Writes today's standup from the chat and the notes.
icon: sun
where: chat, notes
---

Write a short standup for the team: what got done yesterday, what's happening today, and anything
that's blocked. One line per person, by first name, from what they said in the chat and the notes.
```

- `name`: what people see and type after `@` (the folder name is the `@name`).
- `description`: one line on what it does, shown in the gallery.
- `icon`: any icon name from [lucide.dev](https://lucide.dev/icons) (`sun`, `list-checks`, `calendar`).
- `where`: `chat`, `notes`, or both.

What a skill can do: read the channel (or the note) it's used on, reply, react, put an event on the
team's calendar for everyone to add, and hand the work to another skill (`@recap` can ask `@draft`
to write the email). It can't see other channels, other teams or anyone's private notes.

You don't need any of this to make a skill for your own team: in Tentey, go to a team's settings,
then Skills, then New skill, and answer three questions. Skills in this folder are the gallery: every
team has them, nothing to install. A team can customize one by saving its own copy with the same
name. To add a skill to the gallery, open a pull request with your folder; `npm run skills` checks it.

## What agents can do

Every skill gets the same abilities, so you write what it's for and it figures out the how:

- **Set up meetings.** It suggests a time as a card in the chat; each person taps "Add to my calendar".
- **Write docs.** Longer write-ups (a plan, a brief, minutes) arrive as a note card anyone can open.
- **Draft emails.** Drafts show a "Send as email" button. Nothing goes out until a person sends it.
- **Pass work along.** A skill can hand off to another one (`@planner` to `@tasks`), up to three in a row.
- **Make new skills.** Ask "make us a skill that writes Friday updates" and it's added for the team.

In your own chat with Tentey, it can also act for you, using your own accounts on your phone:
move or cancel events on your calendar, make notes, and send an email. Nothing changes and nothing
is sent until you tap it: a move or cancel waits under the reply with Move it / Keep it, and an email
waits with Send, Edit and Don't send. Your account tokens stay on your phone; the server never has them.
