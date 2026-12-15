import { router } from 'expo-router';
import { useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import { ActionSheetIOS, Alert, FlatList, Platform, StyleSheet, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { TentTile } from '@/components/brand/TentMark';
import { KindIcon } from '@/components/notes/KindIcon';
import { Rich } from '@/components/notes/Rich';
import { IconButton, PressableScale, T } from '@/components/ui';
import { ArrowUp, Mail, MessageSquareText, Pin, Plus, Sparkles } from '@/components/ui/icons';
import { useAuth } from '@/services/auth';
import { callAgent, explain } from '@/services/cloud';
import { AGENTS, calledAgent, people, postMessage, type AgentId, type TeamMessage } from '@/services/social';
import { useUI, toast } from '@/state/ui';
import { useTheme } from '@/theme/ThemeProvider';
import { space, type as typeScale } from '@/theme/tokens';

const clock = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

type MessageProps = { m: TeamMessage; mine: boolean; showAuthor: boolean; replies?: number; onActions?: (m: TeamMessage) => void; onOpenReplies?: (m: TeamMessage) => void };

function Message(props: MessageProps) {
  const { m, mine, replies, onActions, onOpenReplies } = props;
  const { colors } = useTheme();
  const align = m.agent ? 'flex-start' : mine ? 'flex-end' : 'flex-start';
  return (
    <PressableScale scaleTo={0.99} onLongPress={onActions ? () => onActions(m) : undefined} delayLongPress={320} accessibilityHint="Long press to pin or reply" style={{ gap: 4 }}>
      {m.pinned_at && !m.reply_to ? (
        <View style={[styles.pinnedTag, { alignSelf: align }]}>
          <Pin size={11} color={colors.textTertiary} strokeWidth={2} />
          <T variant="caption" tone="tertiary">
            Pinned
          </T>
        </View>
      ) : null}
      <MessageBody {...props} />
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

function MessageBody({ m, mine, showAuthor }: MessageProps) {
  const { colors } = useTheme();
  const author = people((s) => (m.author ? s.byId[m.author] : undefined));
  const view = useUI((s) => s.view);
  const agent = m.agent ? AGENTS.find((a) => a.id === m.agent) : undefined;
  const who = agent ? agent.name : mine ? 'You' : author?.name || (author ? `@${author.username}` : 'Someone');
  if (agent) {
    return (
      <View style={{ alignItems: 'flex-start', gap: 6 }}>
        {showAuthor ? (
          <View style={styles.agentHead}>
            <TentTile size={20} />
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
        <View style={[styles.bubble, styles.agentBubble, { backgroundColor: colors.bg, borderColor: colors.border }]}>
          <Rich text={m.body} variant="callout" />
        </View>
        {m.agent === 'draft' ? (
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
      </View>
    );
  }
  return (
    <View style={{ alignItems: mine ? 'flex-end' : 'flex-start', gap: 4 }}>
      {showAuthor ? (
        <T variant="caption" tone="tertiary" style={{ paddingHorizontal: 4 }}>
          {who}  ·  {clock(m.created_at)}
        </T>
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
      {m.body ? (
        <View style={[styles.bubble, { backgroundColor: mine ? colors.accent : colors.surface }]}>
          <T variant="callout" style={{ color: mine ? colors.onAccent : colors.text }}>
            {m.body}
          </T>
        </View>
      ) : null}
    </View>
  );
}

/**
 * A team conversation: the main chat, or the replies under one message. Long-press any message to
 * pin it to the top or reply to it; @ an agent anywhere and it answers in the same place.
 */
export function Conversation({
  teamId,
  items,
  replyCounts,
  replyTo,
  loading,
  header,
  empty,
  onPin,
}: {
  teamId: string;
  items: TeamMessage[];
  replyCounts?: Record<string, number>;
  /** Set in a reply view: new messages go under this one. */
  replyTo?: string;
  loading: boolean;
  header?: ReactElement;
  empty?: ReactElement;
  onPin: (messageId: string, on: boolean) => Promise<void>;
}) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const { user } = useAuth();
  const [draft, setDraft] = useState('');
  const [thinking, setThinking] = useState<AgentId | null>(null);
  const list = useRef<FlatList<TeamMessage>>(null);
  // Typing "@" (or "@re…") offers the agents that match.
  const mention = draft.match(/(?:^|\s)@(\w*)$/)?.[1]?.toLowerCase();
  const suggestions = useMemo(() => (mention === undefined ? [] : AGENTS.filter((a) => a.id.startsWith(mention))), [mention]);
  const pickAgent = (agent: AgentId) => setDraft((d) => d.replace(/@\w*$/, `@${agent} `));

  useEffect(() => {
    if (items.length) setTimeout(() => list.current?.scrollToEnd({ animated: true }), 50);
    // The agent's reply arrived through the live feed.
    if (thinking && items[items.length - 1]?.agent === thinking) setThinking(null);
  }, [items, thinking]);

  const send = async () => {
    const body = draft.trim();
    if (!body) return;
    setDraft('');
    let messageId: string;
    try {
      messageId = await postMessage(teamId, body, undefined, replyTo);
    } catch (e) {
      setDraft(body);
      toast(e instanceof Error ? e.message : 'Couldn’t send', { tone: 'warn' });
      return;
    }
    const agent = calledAgent(body);
    if (!agent) return;
    setThinking(agent);
    try {
      await callAgent(teamId, messageId);
    } catch (e) {
      setThinking(null);
      toast(`${AGENTS.find((a) => a.id === agent)?.name} couldn’t answer: ${explain(e)}`, { tone: 'warn' });
    }
  };

  const openReplies = (m: TeamMessage) => router.push({ pathname: '/team/thread', params: { id: teamId, msg: m.id } });
  const actions = (m: TeamMessage) => {
    if (m.reply_to) return;
    const pinned = Boolean(m.pinned_at);
    const pin = () => void onPin(m.id, !pinned).catch((e: unknown) => toast(e instanceof Error ? e.message : 'Couldn’t do that', { tone: 'warn' }));
    const labels = [pinned ? 'Unpin' : 'Pin to the top', replyTo ? null : 'Reply', 'Cancel'].filter(Boolean) as string[];
    const run = (i: number) => {
      if (labels[i] === 'Reply') openReplies(m);
      else if (labels[i] !== 'Cancel') pin();
    };
    if (Platform.OS === 'ios') ActionSheetIOS.showActionSheetWithOptions({ options: labels, cancelButtonIndex: labels.length - 1 }, run);
    else Alert.alert('Message', undefined, labels.map((text, i) => ({ text, style: text === 'Cancel' ? 'cancel' : 'default', onPress: () => run(i) })));
  };

  return (
    <>
      <FlatList
        ref={list}
        data={items}
        keyExtractor={(m) => m.id}
        contentContainerStyle={{ padding: space.gutter, gap: 12, flexGrow: 1 }}
        ListHeaderComponent={header}
        renderItem={({ item, index }) => {
          const prev = items[index - 1];
          const showAuthor = !prev || prev.author !== item.author || prev.agent !== item.agent || Date.parse(item.created_at) - Date.parse(prev.created_at) > 10 * 60_000;
          return (
            <Message
              m={item}
              mine={!!user && item.author === user.id}
              showAuthor={showAuthor}
              replies={replyCounts?.[item.id]}
              onActions={replyTo ? undefined : actions}
              onOpenReplies={replyTo ? undefined : openReplies}
            />
          );
        }}
        ListFooterComponent={
          thinking ? (
            <View style={styles.agentHead}>
              <TentTile size={20} live />
              <T variant="caption" tone="secondary">
                {AGENTS.find((a) => a.id === thinking)?.name} is reading the thread…
              </T>
            </View>
          ) : undefined
        }
        ListEmptyComponent={loading ? undefined : empty}
      />
      {suggestions.length ? (
        <View style={[styles.suggest, { borderTopColor: colors.border }]}>
          {suggestions.map((a) => (
            <PressableScale key={a.id} onPress={() => pickAgent(a.id)} style={[styles.agentChip, { backgroundColor: colors.surface }]} accessibilityLabel={`Call ${a.name}`}>
              <TentTile size={22} />
              <View>
                <T variant="footnote" style={{ fontWeight: '600' }}>
                  @{a.id}
                </T>
                <T variant="caption" tone="tertiary">
                  {a.job}
                </T>
              </View>
            </PressableScale>
          ))}
        </View>
      ) : null}
      <View style={[styles.composer, { paddingBottom: insets.bottom + 8, borderTopColor: colors.border }]}>
        {replyTo ? null : <IconButton icon={Plus} label="Share a note" onPress={() => router.push({ pathname: '/team/pick', params: { id: teamId } })} />}
        <IconButton icon={Sparkles} label="Call an agent" onPress={() => setDraft((d) => (/(^|\s)@\w*$/.test(d) ? d : `${d}${d && !d.endsWith(' ') ? ' ' : ''}@`))} />
        <View style={[styles.field, { backgroundColor: colors.surface }]}>
          <TextInput
            value={draft}
            onChangeText={setDraft}
            placeholder={replyTo ? 'Reply, or @ an agent' : 'Message, or @ an agent'}
            placeholderTextColor={colors.textTertiary}
            multiline
            style={[typeScale.callout, { flex: 1, color: colors.text, maxHeight: 120, paddingVertical: 8 }]}
          />
        </View>
        <IconButton icon={ArrowUp} label="Send" variant="accent" disabled={!draft.trim()} onPress={() => void send()} />
      </View>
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
  suggest: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingHorizontal: 12, paddingTop: 10, borderTopWidth: StyleSheet.hairlineWidth },
  agentChip: { flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 14, paddingHorizontal: 10, paddingVertical: 8 },
  composer: { flexDirection: 'row', alignItems: 'flex-end', gap: 8, paddingHorizontal: 12, paddingTop: 8, borderTopWidth: StyleSheet.hairlineWidth },
  field: { flex: 1, borderRadius: 20, paddingHorizontal: 14, minHeight: 40, justifyContent: 'center' },
});
