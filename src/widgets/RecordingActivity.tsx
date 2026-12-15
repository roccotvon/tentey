import { Button, Circle, HStack, Image, RoundedRectangle, Spacer, Text, VStack, ZStack } from '@expo/ui/swift-ui';
import {
  activityBackgroundTint,
  buttonBorderShape,
  buttonStyle,
  controlSize,
  font,
  foregroundStyle,
  frame,
  kerning,
  lineLimit,
  monospacedDigit,
  multilineTextAlignment,
  padding,
  renderingMode,
  resizable,
  tint,
} from '@expo/ui/swift-ui/modifiers';
import { createLiveActivity, type LiveActivityComponent } from 'expo-widgets';

export type RecordingProps = {
  /**
   * When the clock would have started had it never been paused, in ms. The timer counts up from it
   * by itself on the lock screen and in the Dynamic Island; the app never has to tick it.
   */
  startedAt: number;
  /** Set while paused: the clock stands still at this moment. */
  pausedAt?: number | null;
  paused: boolean;
  /** The meeting on the calendar right now, "Voice note", or "Taking notes". */
  title: string;
  /** One quiet line under the controls: "Listening", "2 notes written", "Paused by a call". */
  detail: string;
  /** Recording has stopped: the clock freezes and the card says the notes are being written. */
  ended?: boolean;
  /** The tent artwork (a file:// URI in the shared app group). The SF Symbol tent stands in until it's there. */
  mark?: string | null;
  /** Paused and iOS won't let it start again from the lock screen: Stop only, and tap the card to open Tentey. */
  needsApp?: boolean;
  /** Over 50 minutes: the clock has hours, so it gets more room in the Dynamic Island. */
  long?: boolean;
};

/**
 * Tentey on the lock screen and in the Dynamic Island while it records: the tent in its black
 * tile, "Tentey", the meeting's name and a running clock, with Pause and Stop right there (iOS 17+).
 * Ink and paper like the app; the small red dot is the only colour. Runs in the widget extension:
 * no hooks, no app state, no imports beyond Expo UI, everything comes in through props.
 */
// Typed through the const so the function itself has no annotations: its source is what runs in the extension.
const RecordingView: LiveActivityComponent<RecordingProps> = (props, env) => {
  'widget';
  const dark = env.colorScheme === 'dark';
  const stale = Boolean(env.isStale) && !props.ended;
  // Lock screen: paper in light mode, near-black in dark. The Dynamic Island is always black.
  const paper = dark ? '#0B0B0C' : '#FFFFFF';
  const ink = dark ? '#F3F3F0' : '#111110';
  const soft = dark ? '#9A9A96' : '#62625D';
  const faint = dark ? '#5E5E5B' : '#9C9C96';
  const red = dark ? '#FF453A' : '#E5372C';
  const islandInk = '#F3F3F0';
  const islandSoft = '#8E8E8A';
  const still = props.paused || props.ended || stale;

  const status = props.ended ? 'Saved' : stale ? 'Stopped' : props.paused ? 'Paused' : 'Live';
  const detail = props.ended ? 'Writing your notes' : stale ? 'Open Tentey to keep taking notes' : props.detail;

  const mark = (color: string, width: number) =>
    props.mark ? (
      <Image uiImage={props.mark} modifiers={[resizable(), renderingMode('template'), foregroundStyle(color), frame({ width, height: Math.round(width * 0.8) })]} />
    ) : (
      <Image systemName="tent.fill" size={Math.round(width * 0.8)} color={color} />
    );

  const tile = (size: number, fill: string, on: string) => (
    <ZStack modifiers={[frame({ width: size, height: size })]}>
      <RoundedRectangle cornerRadius={Math.round(size * 0.28)} modifiers={[foregroundStyle(fill), frame({ width: size, height: size })]} />
      {mark(on, Math.round(size * 0.56))}
    </ZStack>
  );

  const dot = (size: number) => <Circle modifiers={[foregroundStyle(still ? faint : red), frame({ width: size, height: size })]} />;

  const clock = (size: number, color: string, width?: number) =>
    stale ? (
      <Text modifiers={[font({ size, weight: 'medium' }), foregroundStyle(faint)]}>--:--</Text>
    ) : (
      <Text
        timerInterval={{ lower: new Date(props.startedAt), upper: new Date(props.startedAt + 24 * 3_600_000) }}
        countsDown={false}
        pauseTime={still && props.pausedAt ? new Date(props.pausedAt) : undefined}
        modifiers={[
          font({ size, weight: 'medium' }),
          monospacedDigit(),
          foregroundStyle(still ? soft : color),
          multilineTextAlignment('trailing'),
          frame({ width, alignment: 'trailing' }),
        ]}
      />
    );

  const controls = (color: string) =>
    props.ended || stale ? null : props.needsApp ? (
      <Button target="stop" label="Stop" systemImage="stop.fill" modifiers={[buttonStyle('bordered'), buttonBorderShape('capsule'), controlSize('small'), tint(color)]} />
    ) : (
      <HStack spacing={8}>
        <Button
          target={props.paused ? 'resume' : 'pause'}
          label={props.paused ? 'Resume' : 'Pause'}
          systemImage={props.paused ? 'play.fill' : 'pause.fill'}
          modifiers={[buttonStyle('bordered'), buttonBorderShape('capsule'), controlSize('small'), tint(color)]}
        />
        <Button target="stop" label="Stop" systemImage="stop.fill" modifiers={[buttonStyle('bordered'), buttonBorderShape('capsule'), controlSize('small'), tint(color)]} />
      </HStack>
    );

  const eyebrow = (color: string) => (
    <HStack spacing={6}>
      {dot(6)}
      <Text modifiers={[font({ size: 11, weight: 'semibold' }), kerning(1.1), foregroundStyle(color)]}>{`TENTEY  ·  ${status.toUpperCase()}`}</Text>
    </HStack>
  );

  return {
    banner: (
      <VStack alignment="leading" spacing={12} modifiers={[padding({ horizontal: 18, vertical: 16 }), activityBackgroundTint(paper)]}>
        <HStack spacing={12}>
          {tile(40, ink, paper)}
          <VStack alignment="leading" spacing={3}>
            {eyebrow(soft)}
            <Text modifiers={[font({ size: 17, weight: 'semibold' }), foregroundStyle(ink), lineLimit(1)]}>{props.title}</Text>
          </VStack>
          <Spacer />
          {clock(26, ink)}
        </HStack>
        <HStack spacing={8}>
          <Text modifiers={[font({ size: 13 }), foregroundStyle(soft), lineLimit(1)]}>{detail}</Text>
          <Spacer />
          {controls(ink)}
        </HStack>
      </VStack>
    ),
    bannerSmall: (
      <HStack spacing={8} modifiers={[padding({ all: 10 })]}>
        {mark(ink, 18)}
        <Text modifiers={[font({ size: 13, weight: 'semibold' }), foregroundStyle(ink), lineLimit(1)]}>{props.title}</Text>
        <Spacer />
        {clock(13, ink)}
      </HStack>
    ),
    compactLeading: (
      <HStack spacing={5} modifiers={[padding({ leading: 2 })]}>
        {mark(islandInk, 18)}
      </HStack>
    ),
    compactTrailing: (
      <HStack spacing={5}>
        {dot(6)}
        {clock(14, islandInk, props.long ? 62 : 44)}
      </HStack>
    ),
    minimal: mark(islandInk, 17),
    expandedLeading: (
      <HStack spacing={0} modifiers={[padding({ leading: 4, top: 4 })]}>
        {tile(38, islandInk, '#000000')}
      </HStack>
    ),
    expandedTrailing: <HStack modifiers={[padding({ trailing: 4, top: 6 })]}>{clock(26, islandInk)}</HStack>,
    expandedCenter: (
      <VStack alignment="leading" spacing={2} modifiers={[padding({ top: 4 })]}>
        {eyebrow(islandSoft)}
        <Text modifiers={[font({ size: 15, weight: 'semibold' }), foregroundStyle(islandInk), lineLimit(1)]}>{props.title}</Text>
      </VStack>
    ),
    expandedBottom: (
      <HStack spacing={8} modifiers={[padding({ horizontal: 4, top: 6 })]}>
        <Text modifiers={[font({ size: 13 }), foregroundStyle(islandSoft), lineLimit(1)]}>{detail}</Text>
        <Spacer />
        {controls(islandInk)}
      </HStack>
    ),
  };
};

export default createLiveActivity<RecordingProps>('RecordingActivity', RecordingView);
