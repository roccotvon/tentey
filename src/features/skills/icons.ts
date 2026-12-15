/** The icons a skill can have (server/lib/skills.ts SKILL_ICONS lists the same names). */
import type { ComponentType } from 'react';

import {
  BriefcaseBusiness,
  CalendarPlus,
  ChartLine,
  ClipboardList,
  FileText,
  Gavel,
  HeartHandshake,
  Lightbulb,
  ListChecks,
  Mail,
  Megaphone,
  PenLine,
  Search,
  Sparkles,
  SquareCheck,
  Sun,
  Target,
  Users,
} from '@/components/ui/icons';

type Icon = ComponentType<{ size?: number; color?: string; strokeWidth?: number }>;

export const SKILL_ICONS: Record<string, Icon> = {
  sparkles: Sparkles,
  'list-checks': ListChecks,
  mail: Mail,
  'calendar-plus': CalendarPlus,
  'square-check': SquareCheck,
  sun: Sun,
  gavel: Gavel,
  'file-text': FileText,
  users: Users,
  target: Target,
  lightbulb: Lightbulb,
  megaphone: Megaphone,
  'pen-line': PenLine,
  search: Search,
  briefcase: BriefcaseBusiness,
  'chart-line': ChartLine,
  'heart-handshake': HeartHandshake,
  'clipboard-list': ClipboardList,
};

export const skillIcon = (name: string): Icon => SKILL_ICONS[name] ?? Sparkles;
