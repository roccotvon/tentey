export type PaneId =
  | 'home'
  | 'chats'
  | 'docs'
  | 'notes'
  | 'ask'
  | 'schedule'
  | 'account';

export type NavItem = {
  id: PaneId;
  label: string;
  blurb: string;
  shortcut: string;
};

/** The sidebar, top to bottom. The shortcut is Ctrl+number on Windows and Cmd+number on a Mac. */
export const NAV: NavItem[] = [
  {
    id: 'home',
    label: 'Home',
    blurb: 'What is on today, and what needs you.',
    shortcut: '1',
  },
  {
    id: 'chats',
    label: 'Chats',
    blurb: 'Team chats and direct messages.',
    shortcut: '2',
  },
  {
    id: 'docs',
    label: 'Docs',
    blurb: 'Pages your team writes together.',
    shortcut: '3',
  },
  {
    id: 'notes',
    label: 'Notes',
    blurb: 'Notes from every meeting.',
    shortcut: '4',
  },
  {
    id: 'ask',
    label: 'Ask',
    blurb: 'Ask anything about your meetings and docs.',
    shortcut: '5',
  },
  {
    id: 'schedule',
    label: 'Schedule',
    blurb: 'Your calendar and what comes next.',
    shortcut: '6',
  },
];
