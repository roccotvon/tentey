import { router } from 'expo-router';
import { useEffect, useMemo, useRef, useState, type ReactElement, type ComponentRef } from 'react';
import { FlatList, Modal, Pressable, StyleSheet, TextInput, View } from 'react-native';
import { useReanimatedKeyboardAnimation } from 'react-native-keyboard-controller';
import Animated, { FadeIn, FadeOut, useAnimatedStyle } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { TentTile } from '@/components/brand/TentMark';
import { KindIcon } from '@/components/notes/KindIcon';
import { Rich } from '@/components/notes/Rich';
import { EdgeFade, IconButton, PressableScale, SkeletonChat, T } from '@/components/ui';
import { ArrowUp, FileText, Mail, MessageSquareText, Pin, Plus, Shield, Trash2, X } from '@/components/ui/icons';
import { alert, confirm } from '@/lib/dialog';
import { haptics } from '@/theme/haptics';
import { useAuth } from '@/services/auth';
import { MAX_FILES, notePdf, pickPdfs, pickPhotos, sharePending, takePhoto, uploadAll, type Attachment, type Pending } from '@/services/chatFiles';
import { CloudError, explain } from '@/services/cloud';
import {
  agentName,
  askAgent,
  blockUser,
  deleteMessage,
  blocks,
  GENERAL,
  hidden,
  loadBlocks,
  people,
  postMessage,
  QUICK_REACTIONS,
  reportMessage,
  teamMembers,
  type Profile,
  type AgentId,
  type Reaction,
  type ReportReason,
  type TeamMessage,
} from '@/services/social';
import { useSettings } from '@/state/settings';
import { useUI, toast } from '@/state/ui';
import { useTheme } from '@/theme/ThemeProvider';
import { inputType, space } from '@/theme/tokens';

import { calledSkill, useSeenSkill, useSkills } from '@/features/skills/skills';

import { AgentMark } from './AgentMark';
import { FileTray, MessageFiles } from './ChatFiles';
import { PersonAvatar } from './PersonAvatar';
import { LongText } from './LongText';
import { appear, dimIn, dimOut, rise } from './motion';
import { TeamEvent } from './TeamEvent';
import { TeamTasks } from './TeamTasks';
import { AddTasksButton, NewTaskButton, TaskCard } from './TaskCard';
import { DONE, isTaskCard, tasksFromList } from '@/lib/tasks';
import { postTasks } from '@/services/tasks';

const clock = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
/** Lines of a Tasks agent's list this phone has posted (message id | title), so they aren't offered again. */
const addedHere = new Set<string>();

type MessageProps = {
  m: TeamMessage;
  mine: boolean;
  showAuthor: boolean;
  replies?: number;
  reactions?: Reaction[];
  me?: string;
  onReact?: (m: TeamMessage, emoji: string) => void;
  onActions?: (m: TeamMessage) => void;
  onOpenReplies?: (m: TeamMessage) => void;
  /** Everyone in the chat: who a task is for, and who ticked it. */
  members?: Profile[];
  /** Under the Tasks agent's list: how many lines aren't tasks yet, and posting them. */
  addTasks?: { count: number; other: boolean; busy: boolean; onPress: () => void };
};

/** Reaction pills under a message: one per emoji with its count; yours are filled. Tap to toggle. */
function Reactions({ m, list, me, align, onReact }: { m: TeamMessage; list: Reaction[]; me?: string; align: 'flex-start' | 'flex-end'; onReact?: (m: TeamMessage, emoji: string) => void }) {
  const { colors } = useTheme();
  const groups = useMemo(() => {
    const by = new Map<string, { emoji: string; count: number; mine: boolean; agent: boolean }>();
    for (const r of [...list].reverse()) {
      const g = by.get(r.emoji) ?? { emoji: r.emoji, count: 0, mine: false, agent: false };
      g.count += 1;
      g.mine ||= Boolean(me && r.user_id === me);
      g.agent ||= Boolean(r.agent);
      by.set(r.emoji, g);
    }
    return [...by.values()];
  }, [list, me]);
  if (!groups.length) return null;
  return (
    <View style={[styles.reactions, { alignSelf: align }]}>
      {groups.map((g) => (
        <Animated.View key={g.emoji} entering={appear}>
          <PressableScale
            haptic="tick"
            scaleTo={0.95}
            onPress={onReact ? () => onReact(m, g.emoji) : undefined}
            accessibilityLabel={`${g.emoji} ${g.count}${g.mine ? ', including you' : ''}`}
            style={[styles.reaction, { backgroundColor: g.mine ? colors.accent : colors.surface, borderColor: g.mine ? colors.accentEdge : colors.border }]}
          >
            <T variant="footnote">{g.emoji}</T>
            {g.count > 1 ? (
              <T variant="caption" weight="600" style={{ color: g.mine ? colors.onAccent : colors.textSecondary }}>
                {g.count}
              </T>
            ) : g.agent ? (
              <TentTile size={12} />
            ) : null}
          </PressableScale>
        </Animated.View>
      ))}
    </View>
  );
}

function Message(props: MessageProps) {
  const { m, mine, replies, reactions, me, onReact, onActions, onOpenReplies } = props;
  const { colors } = useTheme();
  const align = m.agent ? 'flex-start' : mine ? 'flex-end' : 'flex-start';
  // A task's ✓ is its tick, not a reaction pill.
  const pills = isTaskCard(m.card) ? reactions?.filter((r) => r.emoji !== DONE) : reactions;
  const lastTap = useRef(0);
  // Double-tap a message to heart it, the way people expect from texting.
  const tap = () => {
    const now = Date.now();
    if (now - lastTap.current < 280 && onReact) {
      lastTap.current = 0;
      haptics.success();
      onReact(m, '❤️');
    } else lastTap.current = now;
  };
  return (
    <PressableScale
      scaleTo={0.99}
      onPress={onReact ? tap : undefined}
      onLongPress={onActions ? () => onActions(m) : undefined}
      delayLongPress={320}
      accessibilityHint="Double tap to heart. Long press to react, pin or reply"
      style={{ gap: 4 }}
    >
      {m.pinned_at && !m.reply_to ? (
        <View style={[styles.pinnedTag, { alignSelf: align }]}>
          <Pin size={11} color={colors.textTertiary} strokeWidth={2} />
          <T variant="caption" tone="tertiary">
            Pinned
          </T>
        </View>
      ) : null}
      <MessageBody {...props} />
      {pills?.length ? <Reactions m={m} list={pills} me={me} align={align} onReact={onReact} /> : null}
      {replies && onOpenReplies ? (
        <PressableScale haptic="tick" onPress={() => onOpenReplies(m)} style={[styles.repliesChip, { alignSelf: align, backgroundColor: colors.surface }]} accessibilityLabel={`${replies} replies`}>
          <MessageSquareText size={13} color={colors.text} strokeWidth={1.8} />
          <T variant="caption" weight="600">
            {replies === 1 ? '1 reply' : `${replies} replies`}
          </T>
        </PressableScale>
      ) : null}
    </PressableScale>
  );
}

function MessageBody({ m, mine, showAuthor, reactions, me, onReact, members, addTasks }: MessageProps) {
  const { colors } = useTheme();
  const author = people((s) => (m.author ? s.byId[m.author] : undefined));
  const view = useUI((s) => s.view);
  const seen = useSeenSkill(m.agent ?? 'tentey', m.team_id);
  const agent = m.agent ? { slug: m.agent, name: seen.name } : undefined;
  const who = agent ? agent.name : mine ? 'You' : author?.name || (author ? `@${author.username}` : 'Someone');
  if (isTaskCard(m.card)) {
    return (
      <TaskCard
        card={m.card}
        author={who}
        mine={mine && !agent}
        showAuthor={showAuthor}
        createdAt={m.created_at}
        ticks={reactions?.filter((r) => r.emoji === DONE && r.user_id) ?? []}
        me={me}
        members={members}
        onToggle={onReact ? () => onReact(m, DONE) : undefined}
      />
    );
  }
  if (agent) {
    return (
      <View style={{ alignItems: 'flex-start', gap: 6 }}>
        {showAuthor ? (
          <View style={styles.agentHead}>
            <AgentMark slug={agent.slug} icon={seen.icon} size={20} />
            <T variant="caption" style={{ fontWeight: '600' }}>
              {agent.name}
            </T>
            <T variant="caption" tone="tertiary">
              agent  ·  {clock(m.created_at)}
            </T>
          </View>
        ) : null}
        {m.note ? (
          <PressableScale
            scaleTo={0.98}
            onPress={() => {
              view({ note: m.note!, from: m.note!.mergedFrom?.join(' and ') ?? agent.name });
              router.push('/shared-note');
            }}
            style={[styles.noteCard, { backgroundColor: colors.surface, borderColor: colors.borderStrong }]}
          >
            <View style={styles.noteTop}>
              <TentTile size={24} />
              <T variant="caption" tone="tertiary" style={{ flex: 1 }}>
                {m.note.merged ? `Combined from ${m.note.mergedFrom?.join(' and ') ?? 'two recordings'}` : 'Note'}
              </T>
            </View>
            <T variant="headline" numberOfLines={2}>
              {m.note.title || 'Untitled'}
            </T>
            {m.note.summary ? <Rich text={m.note.summary} variant="footnote" tone="secondary" numberOfLines={3} /> : null}
          </PressableScale>
        ) : null}
        <MessageFiles list={m.attachments} mine={false} />
        {m.body ? (
          <View style={[styles.bubble, styles.agentBubble, { backgroundColor: colors.bg, borderColor: colors.border }]}>
            <LongText body={m.body} rich />
          </View>
        ) : null}
        {m.card?.type === 'event' ? <TeamEvent messageId={m.id} e={m.card} /> : null}
        {m.card?.type === 'tasks' ? (
          <TeamTasks
            messageId={m.id}
            card={m.card}
            me={me}
            from={agent.name}
            // The team sees it was taken on: a check from them on the message (once).
            onAccepted={() => {
              if (!reactions?.some((r) => r.user_id === me && r.emoji === '✅')) onReact?.(m, '✅');
            }}
          />
        ) : null}
        {m.agent === 'draft' || /^subject:/i.test(m.body) ? (
          <PressableScale
            haptic="tick"
            onPress={() => {
              const [first, ...rest] = m.body.split('\n');
              const subject = /^subject:/i.test(first) ? first.replace(/^subject:\s*/i, '') : '';
              router.push({ pathname: '/compose', params: { subject, body: (subject ? rest.join('\n') : m.body).replace(/\*\*/g, '').trim() } });
            }}
            style={[styles.agentChip, { backgroundColor: colors.surface }]}
            accessibilityLabel="Send as email"
          >
            <Mail size={15} color={colors.text} strokeWidth={1.8} />
            <T variant="footnote" weight="600">
              Send as email
            </T>
          </PressableScale>
        ) : null}
        {addTasks ? <AddTasksButton {...addTasks} /> : null}
      </View>
    );
  }
  return (
    <View style={{ alignItems: mine ? 'flex-end' : 'flex-start', gap: 4 }}>
      {showAuthor && mine ? (
        <T variant="caption" tone="tertiary" style={{ paddingHorizontal: 4 }}>
          {who}  ·  {clock(m.created_at)}
        </T>
      ) : showAuthor ? (
        <View style={styles.agentHead}>
          <PersonAvatar person={author} name={who} size={20} />
          <T variant="caption" tone="tertiary">
            {who}  ·  {clock(m.created_at)}
          </T>
        </View>
      ) : null}
      {m.note ? (
        <PressableScale
          scaleTo={0.98}
          onPress={() => {
            view({ note: m.note!, from: who });
            router.push('/shared-note');
          }}
          style={[styles.noteCard, { backgroundColor: colors.surface, borderColor: colors.border }]}
        >
          <View style={styles.noteTop}>
            <KindIcon note={{ kind: m.note.kind, source: 'heard' }} size={24} />
            <T variant="caption" tone="tertiary" style={{ flex: 1 }}>
              Shared note
            </T>
          </View>
          <T variant="headline" numberOfLines={2}>
            {m.note.title || 'Untitled'}
          </T>
          {m.note.summary ? (
            <T variant="footnote" tone="secondary" numberOfLines={3}>
              {m.note.summary}
            </T>
          ) : null}
        </PressableScale>
      ) : null}
      <MessageFiles list={m.attachments} mine={mine} />
      {m.body ? (
        <View style={[styles.bubble, mine ? { backgroundColor: colors.surface2 } : { backgroundColor: colors.bg, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border }]}>
          <LongText body={m.body} />
        </View>
      ) : null}
    </View>
  );
}

/**
 * A team conversation: one channel's chat, or the replies under one message. Long-press any message
 * to react, pin it or reply to it. The Tentey button in the composer calls an agent, which answers
 * in the same place from this channel only.
 */
export function Conversation({
  teamId,
  channelId = null,
  channelName = GENERAL,
  items,
  replyCounts,
  replyTo,
  loading,
  header,
  empty,
  onPin,
  reactions,
  onReact,
  direct = false,
  footer,
}: {
  /** Shown instead of the message box, e.g. a request you haven't answered yet. */
  footer?: ReactElement;
  /** A direct message: words read "Message Jack", not "#general". */
  direct?: boolean;
  teamId: string;
  /** The channel new messages go to; null is General. Ignored in a reply view. */
  channelId?: string | null;
  channelName?: string;
  items: TeamMessage[];
  replyCounts?: Record<string, number>;
  /** Set in a reply view: new messages go under this one. */
  replyTo?: string;
  loading: boolean;
  header?: ReactElement;
  empty?: ReactElement;
  onPin: (messageId: string, on: boolean) => Promise<void>;
  reactions?: Reaction[];
  onReact?: (messageId: string, emoji: string) => Promise<void>;
}) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  // The home-indicator gap only matters with the keyboard down; with it up the bar sits right on it.
  const kb = useReanimatedKeyboardAnimation();
  const seat = useAnimatedStyle(() => ({ paddingBottom: 8 + insets.bottom * (1 - kb.progress.value) }));
  const { user } = useAuth();
  const [draft, setDraft] = useState('');
  /** Photos and PDFs waiting to go with the next message, and whether they're uploading. */
  const [files, setFiles] = useState<Pending[]>([]);
  const [sending, setSending] = useState(false);
  const [thinking, setThinking] = useState<AgentId | null>(null);
  const skills = useSkills(teamId);
  const [members, setMembers] = useState<Profile[]>([]);
  useEffect(() => {
    void teamMembers(teamId).then(setMembers, () => {});
  }, [teamId]);
  const [menuFor, setMenuFor] = useState<TeamMessage | null>(null);
  const about = useSettings((st) => st.about.team);
  // Messages you reported, and anything from people you blocked, never show.
  const blocked = blocks((b) => b.ids);
  const blocksLoaded = blocks((b) => b.loaded);
  const reported = hidden((h) => h.ids);
  useEffect(() => {
    if (!blocksLoaded) void loadBlocks();
  }, [blocksLoaded]);
  const shown = useMemo(() => items.filter((m) => !reported.has(m.id) && !(m.author && blocked.has(m.author))), [items, reported, blocked]);
  const byMessage = useMemo(() => {
    const out: Record<string, Reaction[]> = {};
    for (const r of reactions ?? []) (out[r.message_id] ??= []).push(r);
    return out;
  }, [reactions]);
  const react = (m: TeamMessage, emoji: string) => {
    void onReact?.(m.id, emoji).catch((e: unknown) => toast(e instanceof Error ? e.message : 'Couldn’t react', { tone: 'warn' }));
  };
  const list = useRef<FlatList<TeamMessage>>(null);
  const where = replyTo ? 'thread' : 'channel';

  // ---------- tasks ----------
  // The titles already posted as tasks here, so the Tasks agent's list isn't added twice.
  const taskTitles = useMemo(() => new Set(shown.flatMap((m) => (isTaskCard(m.card) ? [m.card.title.toLowerCase()] : []))), [shown]);
  const [adding, setAdding] = useState<Set<string>>(new Set());
  const addTasksFor = (m: TeamMessage): MessageProps['addTasks'] => {
    if (m.agent !== 'tasks' || !members.length) return undefined;
    const lines = tasksFromList(m.body, members);
    if (!lines.length) return undefined;
    const left = lines.filter((t) => !taskTitles.has(t.title.toLowerCase()) && !addedHere.has(`${m.id}|${t.title.toLowerCase()}`));
    return {
      count: left.length,
      other: left.length < lines.length,
      busy: adding.has(m.id),
      onPress: () => {
        haptics.tick();
        setAdding((s) => new Set(s).add(m.id));
        const done = new Set(taskTitles);
        // Tasks go where the list is: its channel (a reply's channel is its parent's).
        void postTasks(teamId, m.channel_id ?? null, left, members, done)
          .then(({ added }) => {
            if (added) haptics.success();
            if (added && replyTo) toast(`Added ${added} ${added === 1 ? 'task' : 'tasks'} to the chat`);
          })
          .catch((e: unknown) => toast(e instanceof Error ? e.message : 'Couldn’t add the tasks', { tone: 'warn' }))
          .finally(() => {
            // The ones that went up (postTasks adds each to `done`) aren't offered again, even if a later one failed.
            for (const t of left) if (done.has(t.title.toLowerCase())) addedHere.add(`${m.id}|${t.title.toLowerCase()}`);
            setAdding((s) => {
              const next = new Set(s);
              next.delete(m.id);
              return next;
            });
          });
      },
    };
  };
  const newTask = () => router.push({ pathname: '/team/task', params: { id: teamId, ...(channelId ? { channel: channelId } : {}) } });

  // Stay at the newest message once the list has laid it out; opening the chat jumps straight there.
  const settled = useRef(false);
  // A new message, or anything while you're at the bottom, moves the list; ticking a task or
  // reacting further up (which changes its height too) leaves you where you are.
  const followed = useRef(0);
  const atEnd = useRef(true);
  const follow = () => {
    if (!items.length) return;
    if (settled.current && items.length === followed.current && !atEnd.current) return;
    followed.current = items.length;
    list.current?.scrollToEnd({ animated: settled.current });
    settled.current = true;
  };
  useEffect(() => {
    // The agent's reply arrived through the live feed.
    if (thinking && items[items.length - 1]?.agent === thinking) setThinking(null);
  }, [items, thinking]);

  /** "@recap", "@planner" or any of the team's skills anywhere in a message calls it to answer. */
  const mentioned = (body: string): AgentId | null => calledSkill(body, skills)?.slug ?? null;

  /**
   * One agent handing work to another: the next one reacts 👀 to the last one's message while it
   * works, so the chat says who's on it until their reply lands.
   */
  const handingTo = useMemo(() => {
    const last = shown[shown.length - 1];
    if (!last?.agent || Date.now() - Date.parse(last.created_at) > 3 * 60_000) return null;
    return byMessage[last.id]?.find((x) => x.agent && x.agent !== last.agent && x.emoji === '👀')?.agent ?? null;
  }, [shown, byMessage]);
  const working = thinking ?? handingTo;

  /** Typing "@" opens a short list of the team's agents and people; picking one fills it in. */
  const at = /(?:^|\s)@([a-z0-9_.-]{0,32})$/i.exec(draft);
  const suggestions = useMemo(() => {
    if (!at) return [];
    const q = at[1].toLowerCase();
    const agents = skills
      .filter((k) => k.places.includes('chat') && (k.slug.startsWith(q) || k.name.toLowerCase().startsWith(q)))
      .slice(0, q ? 5 : 4)
      .map((k) => ({ key: `s:${k.slug}`, handle: k.slug, title: k.name, line: k.description, icon: k.icon, agent: true }));
    const people = members
      .filter((p) => p.id !== user?.id && (p.username.startsWith(q) || (p.name || '').toLowerCase().startsWith(q)))
      .slice(0, 4)
      .map((p) => ({ key: `p:${p.id}`, handle: p.username, title: p.name || `@${p.username}`, line: `@${p.username}`, icon: '', agent: false }));
    return [...agents, ...people];
  }, [at?.[1], skills, members, user?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const pickHandle = (handle: string) => {
    haptics.tick();
    setDraft((d) => d.replace(/@[a-z0-9_.-]{0,32}$/i, `@${handle} `));
    input.current?.focus();
  };

  const send = async () => {
    const body = draft.trim();
    const queued = files;
    if ((!body && !queued.length) || sending) return;
    // The first time anyone posts, the rules, once (App Store Guideline 1.2).
    if (!useSettings.getState().chatRules) {
      const ok = await confirm(
        'Before you post',
        'Be kind. No spam, harassment, hate or sexual content. Anyone can report a message or block you, and we review every report within 24 hours. Breaking the rules gets your account removed.',
        'I agree',
      );
      if (!ok) return;
      useSettings.getState().set({ chatRules: true });
    }
    setDraft('');
    setSending(true);
    try {
      // Files go up first; if one can't, nothing posts and everything stays in the box.
      let sent: Attachment[] = [];
      if (queued.length) {
        try {
          sent = await uploadAll(teamId, queued);
        } catch (e) {
          setDraft(body);
          toast(e instanceof Error ? e.message : 'Couldn’t send those files', { tone: 'warn' });
          return;
        }
      }
      const agent = body ? mentioned(body) : null;
      if (agent) {
        setThinking(agent);
        try {
          await askAgent(teamId, agent, body, { channelId, replyTo, files: sent }, about);
          setFiles([]);
          // Normally the reply arriving clears this; an agent that only reacted posts no reply.
          setTimeout(() => setThinking((cur) => (cur === agent ? null : cur)), 1500);
        } catch (e) {
          setThinking(null);
          if (e instanceof CloudError) {
            // The message posted; only the agent couldn't answer.
            setFiles([]);
            toast(`${agentName(agent, teamId)} couldn’t answer: ${explain(e)}`, { tone: 'warn' });
          } else {
            // The message itself didn't post: give back what was typed.
            setDraft(body);
            toast(e instanceof Error ? e.message : 'Couldn’t send', { tone: 'warn' });
          }
        }
        return;
      }
      try {
        await postMessage(teamId, body, undefined, replyTo, channelId, sent);
        setFiles([]);
      } catch (e) {
        setDraft(body);
        toast(e instanceof Error ? e.message : 'Couldn’t send', { tone: 'warn' });
      }
    } finally {
      setSending(false);
    }
  };

  /** The plus button: photos, the camera, a PDF from Files, or (not in replies) one of your notes. */
  const attach = () => {
    haptics.tick();
    const room = MAX_FILES - files.length;
    const add = (get: () => Promise<Pending[] | Pending | null>) =>
      void get()
        .then((got) => {
          const list = Array.isArray(got) ? got : got ? [got] : [];
          if (list.length) setFiles((cur) => [...cur, ...list].slice(0, MAX_FILES));
        })
        .catch((e: unknown) => toast(e instanceof Error ? e.message : 'Couldn’t add that', { tone: 'warn' }));
    const shareNote = { text: 'Share a note', onPress: () => router.push({ pathname: '/team/pick', params: { id: teamId, ...(channelId ? { channel: channelId } : {}) } }) };
    if (room <= 0) {
      alert(`${MAX_FILES} files is the most one message can carry`, 'Send this one first, then add more.', replyTo ? undefined : [shareNote, { text: 'OK', style: 'cancel' }]);
      return;
    }
    alert('Add to your message', undefined, [
      { text: 'Photo library', onPress: () => add(() => pickPhotos(room)) },
      { text: 'Take a photo', onPress: () => add(takePhoto) },
      { text: 'PDF from Files', onPress: () => add(() => pickPdfs(room)) },
      ...(replyTo ? [] : [shareNote]),
      { text: 'Cancel', style: 'cancel' },
    ]);
  };

  /** A shared note's long-press "Make a PDF": send it into this chat, or share or save it. */
  const makePdf = (m: TeamMessage) => {
    if (!m.note) return;
    const note = m.note;
    void notePdf(note)
      .then((pdf) =>
        alert(`“${note.title || 'Untitled'}” is ready as a PDF`, `${pdf.pages ? `${pdf.pages} ${pdf.pages === 1 ? 'page' : 'pages'}. ` : ''}Send it here, or share or save it.`, [
          { text: replyTo ? 'Add to my reply' : 'Add to my message', onPress: () => setFiles((cur) => [...cur, pdf].slice(0, MAX_FILES)) },
          { text: 'Share or save', onPress: () => void sharePending(pdf).catch((e: unknown) => toast(e instanceof Error ? e.message : 'Couldn’t share it', { tone: 'warn' })) },
          { text: 'Cancel', style: 'cancel' },
        ]),
      )
      .catch((e: unknown) => toast(e instanceof Error ? e.message : 'Couldn’t make the PDF', { tone: 'warn' }));
  };

  /** The Tentey button puts "@tentey " at the start of the message and opens the keyboard. */
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  const tentey = () => {
    setDraft((d) => (mentioned(d) ? d : `@tentey ${d.trimStart()}`));
    input.current?.focus();
  };

  const openReplies = (m: TeamMessage) => router.push({ pathname: '/team/thread', params: { id: teamId, msg: m.id } });
  const actions = (m: TeamMessage) => {
    haptics.tick();
    setMenuFor(m);
  };
  const pin = (m: TeamMessage) =>
    void onPin(m.id, !m.pinned_at).catch((e: unknown) => toast(e instanceof Error ? e.message : 'Couldn’t do that', { tone: 'warn' }));

  const report = (m: TeamMessage) => {
    const send = (reason: ReportReason) =>
      void reportMessage(m.id, reason)
        .then(() => toast('Reported. We review every report within 24 hours.'))
        .catch((e: unknown) => toast(e instanceof Error ? e.message : 'Couldn’t report', { tone: 'warn' }));
    alert('Report this message?', 'It’s hidden for you now, and we’ll review it within 24 hours.', [
      { text: 'Spam', onPress: () => send('spam') },
      { text: 'Harassment or hate', onPress: () => send('harassment') },
      { text: 'Inappropriate', onPress: () => send('inappropriate') },
      { text: 'Something else', onPress: () => send('other') },
      { text: 'Cancel', style: 'cancel' },
    ]);
  };
  const remove = (m: TeamMessage) =>
    alert('Delete this message?', m.reply_to ? 'It’s removed for everyone in the team.' : 'It’s removed for everyone in the team, with any replies under it.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => void deleteMessage(m.id, m.attachments).catch((e: unknown) => toast(e instanceof Error ? e.message : 'Couldn’t delete', { tone: 'warn' })),
      },
    ]);
  const block = (m: TeamMessage) => {
    if (!m.author) return;
    const who = people.getState().byId[m.author];
    const name = who?.name || (who?.username ? `@${who.username}` : 'this person');
    alert(`Block ${name}?`, 'You won’t see their messages anywhere in Tentey. They aren’t told.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Block',
        style: 'destructive',
        onPress: () =>
          void blockUser(m.author as string)
            .then(() => toast(`Blocked ${name}`))
            .catch((e: unknown) => toast(e instanceof Error ? e.message : 'Couldn’t block', { tone: 'warn' })),
      },
    ]);
  };

  return (
    <>
      {/* Messages fade out under the header and the typing bar instead of being cut off by a line. */}
      <View style={{ flex: 1 }}>
        <FlatList
          ref={list}
          data={shown}
          keyExtractor={(m) => m.id}
          onContentSizeChange={follow}
          onScroll={(e) => {
            const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent;
            atEnd.current = contentSize.height - contentOffset.y - layoutMeasurement.height < 120;
          }}
          scrollEventThrottle={64}
          contentContainerStyle={{ padding: space.gutter, gap: 12, flexGrow: 1 }}
          ListHeaderComponent={header}
          renderItem={({ item, index }) => {
            const prev = shown[index - 1];
            const showAuthor = !prev || prev.author !== item.author || prev.agent !== item.agent || Date.parse(item.created_at) - Date.parse(prev.created_at) > 10 * 60_000;
            return (
              <Message
                m={item}
                mine={!!user && item.author === user.id}
                showAuthor={showAuthor}
                replies={replyCounts?.[item.id]}
                reactions={byMessage[item.id]}
                me={user?.id}
                onReact={onReact ? react : undefined}
                onActions={actions}
                onOpenReplies={replyTo ? undefined : openReplies}
                members={members}
                addTasks={addTasksFor(item)}
              />
            );
          }}
          ListFooterComponent={
            working ? (
              <Animated.View key={working} entering={FadeIn.duration(200)} exiting={FadeOut.duration(150)} style={styles.agentHead}>
                <WorkingMark slug={working} teamId={teamId} />
                <T variant="caption" tone="secondary">
                  {thinking ? `${agentName(working, teamId)} is reading ${replyTo ? 'the thread' : direct ? 'the chat' : `#${channelName}`}…` : `${agentName(working, teamId)} is on it…`}
                </T>
              </Animated.View>
            ) : undefined
          }
          ListEmptyComponent={loading ? <SkeletonChat /> : empty}
        />
        <EdgeFade edge="top" color={colors.bg} size={14} />
        <EdgeFade edge="bottom" color={colors.bg} size={14} />
      </View>
      <Modal visible={Boolean(menuFor)} transparent animationType="none" onRequestClose={() => setMenuFor(null)}>
        {menuFor ? (
          <Pressable style={styles.scrim} onPress={() => setMenuFor(null)} accessibilityLabel="Close">
            <Animated.View entering={dimIn} exiting={dimOut} style={[StyleSheet.absoluteFill, { backgroundColor: colors.scrim }]} />
            <Animated.View entering={rise} style={[styles.menu, { backgroundColor: colors.bgElevated, borderColor: colors.border }]}>
              {onReact ? (
                <View style={styles.emojiRow}>
                  {QUICK_REACTIONS.map((e) => (
                    <PressableScale
                      key={e}
                      haptic="tick"
                      scaleTo={0.9}
                      onPress={() => {
                        react(menuFor, e);
                        setMenuFor(null);
                      }}
                      accessibilityLabel={`React ${e}`}
                      style={styles.emoji}
                    >
                      <T style={{ fontSize: 28 }}>{e}</T>
                    </PressableScale>
                  ))}
                </View>
              ) : null}
              {menuFor.reply_to ? null : (
                <View style={[styles.menuActions, { borderTopColor: colors.border }]}>
                  <PressableScale haptic="tick" onPress={() => (pin(menuFor), setMenuFor(null))} style={styles.menuItem} accessibilityLabel={menuFor.pinned_at ? 'Unpin' : 'Pin to the top'}>
                    <Pin size={17} color={colors.text} strokeWidth={1.8} />
                    <T variant="callout">{menuFor.pinned_at ? 'Unpin' : 'Pin to the top'}</T>
                  </PressableScale>
                  {replyTo ? null : (
                    <PressableScale haptic="tick" onPress={() => (openReplies(menuFor), setMenuFor(null))} style={styles.menuItem} accessibilityLabel="Reply">
                      <MessageSquareText size={17} color={colors.text} strokeWidth={1.8} />
                      <T variant="callout">Reply</T>
                    </PressableScale>
                  )}
                </View>
              )}
              {menuFor.note ? (
                <View style={[styles.menuActions, { borderTopColor: colors.border }]}>
                  <PressableScale haptic="tick" onPress={() => (setMenuFor(null), setTimeout(() => makePdf(menuFor), 250))} style={styles.menuItem} accessibilityLabel="Make a PDF of this note">
                    <FileText size={17} color={colors.text} strokeWidth={1.8} />
                    <T variant="callout">Make a PDF</T>
                  </PressableScale>
                </View>
              ) : null}
              {user && menuFor.author === user.id ? (
                <View style={[styles.menuActions, { borderTopColor: colors.border }]}>
                  <PressableScale haptic="tick" onPress={() => (setMenuFor(null), setTimeout(() => remove(menuFor), 250))} style={styles.menuItem} accessibilityLabel="Delete">
                    <Trash2 size={17} color={colors.danger} strokeWidth={1.8} />
                    <T variant="callout" style={{ color: colors.danger }}>Delete</T>
                  </PressableScale>
                </View>
              ) : (
                <View style={[styles.menuActions, { borderTopColor: colors.border }]}>
                  <PressableScale haptic="tick" onPress={() => (setMenuFor(null), setTimeout(() => report(menuFor), 250))} style={styles.menuItem} accessibilityLabel="Report">
                    <Shield size={17} color={colors.danger} strokeWidth={1.8} />
                    <T variant="callout" style={{ color: colors.danger }}>Report</T>
                  </PressableScale>
                  {menuFor.author ? (
                    <PressableScale haptic="tick" onPress={() => (setMenuFor(null), setTimeout(() => block(menuFor), 250))} style={styles.menuItem} accessibilityLabel="Block">
                      <X size={17} color={colors.danger} strokeWidth={1.8} />
                      <T variant="callout" style={{ color: colors.danger }}>Block</T>
                    </PressableScale>
                  ) : null}
                </View>
              )}
            </Animated.View>
          </Pressable>
        ) : null}
      </Modal>
      <Animated.View style={seat}>
        {footer ?? (
        <>
        {suggestions.length ? (
          <Animated.View entering={FadeIn.duration(160)} exiting={FadeOut.duration(120)} style={[styles.picker, { backgroundColor: colors.bgElevated, borderColor: colors.border }]}>
            {suggestions.map((sg, i) => {
              return (
                <PressableScale
                  key={sg.key}
                  scaleTo={0.99}
                  onPress={() => pickHandle(sg.handle)}
                  accessibilityLabel={`Mention ${sg.title}`}
                  style={[styles.pick, i < suggestions.length - 1 && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border }]}
                >
                  {sg.agent ? <AgentMark slug={sg.handle} icon={sg.icon} size={26} /> : <View style={[styles.pickPerson, { backgroundColor: colors.surface2 }]}><T variant="caption" weight="600">{sg.title.replace('@', '').slice(0, 1).toUpperCase()}</T></View>}
                  <View style={{ flex: 1 }}>
                    <T variant="subhead" weight="600" numberOfLines={1}>
                      {sg.agent ? `@${sg.handle}` : sg.title}
                    </T>
                    <T variant="caption" tone="tertiary" numberOfLines={1}>
                      {sg.line}
                    </T>
                  </View>
                  {sg.agent ? (
                    <T variant="caption" tone="tertiary">
                      agent
                    </T>
                  ) : null}
                </PressableScale>
              );
            })}
          </Animated.View>
        ) : null}
        <FileTray pending={files} sending={sending} onRemove={(id) => setFiles((cur) => cur.filter((p) => p.id !== id))} />
        <View style={styles.composer}>
        <IconButton icon={Plus} label={replyTo ? 'Add photos or a PDF' : 'Add photos, a PDF or a note'} onPress={attach} disabled={sending} />
        <PressableScale
          haptic="tick"
          scaleTo={0.92}
          hitSlop={8}
          disabled={Boolean(working)}
          onPress={tentey}
          accessibilityLabel="Mention Tentey"
          accessibilityHint={`Starts your message with @tentey, so Tentey answers from this ${where}`}
          style={styles.tentey}
        >
          <TentTile size={34} live={Boolean(working)} soft />
        </PressableScale>
        {replyTo || draft ? null : <NewTaskButton onPress={newTask} />}
        <View style={[styles.field, { backgroundColor: colors.surface }]}>
          <TextInput
            ref={input}
            value={draft}
            onChangeText={setDraft}
            placeholder={replyTo ? 'Reply, or @tentey' : direct ? `Message ${channelName}, or @tentey` : `Message #${channelName}, or @tentey`}
            placeholderTextColor={colors.textTertiary}
            multiline
            style={[inputType.callout, { flex: 1, color: colors.text, maxHeight: 120, paddingVertical: 8 }]}
          />
        </View>
        <IconButton icon={ArrowUp} label="Send" variant="accent" disabled={(!draft.trim() && !files.length) || sending} onPress={() => void send()} />
        </View>
        </>
        )}
      </Animated.View>
    </>
  );
}

const styles = StyleSheet.create({
  pinnedTag: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 4 },
  repliesChip: { flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 12, paddingHorizontal: 10, paddingVertical: 6, marginTop: 2 },
  bubble: { maxWidth: '82%', borderRadius: 18, paddingHorizontal: 14, paddingVertical: 9 },
  noteCard: { width: '82%', borderRadius: 18, padding: 14, gap: 5, borderWidth: StyleSheet.hairlineWidth },
  noteTop: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  agentHead: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 4 },
  agentBubble: { maxWidth: '90%', borderWidth: StyleSheet.hairlineWidth, borderBottomLeftRadius: 6 },
  tentey: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  agentChip: { flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 14, paddingHorizontal: 10, paddingVertical: 8 },
  composer: { flexDirection: 'row', alignItems: 'flex-end', gap: 8, paddingHorizontal: 12, paddingTop: 6 },
  picker: { marginHorizontal: 12, marginBottom: 6, borderRadius: 18, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  pick: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, paddingVertical: 9 },
  pickPerson: { width: 26, height: 26, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
  field: { flex: 1, borderRadius: 20, paddingHorizontal: 14, minHeight: 40, justifyContent: 'center' },
  reactions: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: -2, paddingHorizontal: 4 },
  reaction: { flexDirection: 'row', alignItems: 'center', gap: 4, height: 28, paddingHorizontal: 9, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth },
  scrim: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 24 },
  menu: { borderRadius: 24, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden', minWidth: 300 },
  emojiRow: { flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 12, paddingVertical: 10 },
  emoji: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  menuActions: { borderTopWidth: StyleSheet.hairlineWidth },
  menuItem: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 18, paddingVertical: 14 },
});

/** The working agent's tile, pulsing. */
function WorkingMark({ slug, teamId }: { slug: string; teamId: string }) {
  const seen = useSeenSkill(slug, teamId);
  return <AgentMark slug={slug} icon={seen.icon} size={20} live />;
}
