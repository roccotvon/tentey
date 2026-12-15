import { HStack, Image, Spacer, Text, VStack } from '@expo/ui/swift-ui';
import { font, foregroundStyle, monospacedDigit, padding } from '@expo/ui/swift-ui/modifiers';
import { createLiveActivity } from 'expo-widgets';

export type RecordingProps = {
  /** When this run of listening started, in ms. The timer counts up from it on the lock screen by itself. */
  startedAt: number;
  paused: boolean;
  /** Notes written so far in this run. */
  notes: number;
};

/**
 * On the lock screen and in the Dynamic Island while Tentey is listening: a red waveform, "Taking notes"
 * and a running timer, so it's obvious at a glance that Tentey is still recording with the phone locked.
 * Runs in the widget extension: no hooks, no app state, everything it needs comes in through props.
 */
const RecordingView = (props: RecordingProps) => {
  'widget';
  const red = '#FF3B30';
  const since = new Date(props.startedAt);
  const status = props.paused ? 'Paused' : 'Taking notes';
  const detail = props.notes === 0 ? 'Tentey is listening' : props.notes === 1 ? '1 note written' : `${props.notes} notes written`;
  const clock = props.paused ? (
    <Text modifiers={[font({ size: 15, weight: 'semibold' }), foregroundStyle('#8E8E93')]}>Paused</Text>
  ) : (
    <Text date={since} dateStyle="timer" modifiers={[font({ size: 15, weight: 'semibold' }), monospacedDigit(), foregroundStyle(red)]} />
  );
  return {
    banner: (
      <HStack spacing={12} modifiers={[padding({ all: 16 })]}>
        <Image systemName={props.paused ? 'pause.circle.fill' : 'waveform.circle.fill'} color={props.paused ? '#8E8E93' : red} />
        <VStack alignment="leading" spacing={2}>
          <Text modifiers={[font({ size: 16, weight: 'semibold' })]}>{`Tentey · ${status}`}</Text>
          <Text modifiers={[font({ size: 13 }), foregroundStyle('#8E8E93')]}>{detail}</Text>
        </VStack>
        <Spacer />
        {clock}
      </HStack>
    ),
    compactLeading: <Image systemName="waveform" color={props.paused ? '#8E8E93' : red} />,
    compactTrailing: clock,
    minimal: <Image systemName="waveform" color={props.paused ? '#8E8E93' : red} />,
    expandedLeading: <Image systemName="waveform.circle.fill" color={red} />,
    expandedTrailing: clock,
    expandedBottom: <Text modifiers={[font({ size: 14 }), foregroundStyle('#8E8E93')]}>{`${status} · ${detail}`}</Text>,
  };
};

export default createLiveActivity<RecordingProps>('RecordingActivity', RecordingView);
