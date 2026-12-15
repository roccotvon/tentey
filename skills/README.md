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
