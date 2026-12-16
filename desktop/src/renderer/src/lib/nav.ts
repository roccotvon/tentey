import { CalendarDays, FileText, House, MessagesSquare, NotebookPen } from 'lucide-react';
import type { ComponentType } from 'react';

import { TentIcon } from '@/components/TentMark';

type Icon = ComponentType<{ size?: number | string; strokeWidth?: number | string; color?: string }>;

export type PaneId = 'home' | 'chats' | 'docs' | 'notes' | 'ask' | 'schedule';

/** The sidebar, in order. Ctrl/⌘ + 1 to 6 picks them. */
export const PANES: { id: PaneId; label: string; icon: Icon; blurb: string }[] = [
  { id: 'home', label: 'Home', icon: House, blurb: 'Your day at a glance.' },
  { id: 'chats', label: 'Chats', icon: MessagesSquare, blurb: 'Team group chats, with agents you can call in.' },
  { id: 'docs', label: 'Docs', icon: FileText, blurb: 'Notes and docs your team shares.' },
  { id: 'notes', label: 'Notes', icon: NotebookPen, blurb: 'Every meeting, written up with its action items.' },
  { id: 'ask', label: 'Ask', icon: TentIcon, blurb: 'Ask anything about your team’s meetings and work.' },
  { id: 'schedule', label: 'Schedule', icon: CalendarDays, blurb: 'Find a time with anyone, by their @username.' },
];
