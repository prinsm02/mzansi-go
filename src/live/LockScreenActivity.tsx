// iPhone lock screen + Dynamic Island while recording (v1.5.0, 11 Dec 2026): an iOS Live Activity made with expo-widgets.
// The clock ticks by itself on the lock screen (a SwiftUI timer from `startMs`); distance, pace and the next turn are
// updated by the app every few seconds while it records in the background. Runs in its own small runtime, so
// everything it needs is inside the function (no hooks, no outside constants).
import { HStack, Spacer, Text, VStack } from '@expo/ui/swift-ui';
import { font, foregroundStyle, monospacedDigit, padding } from '@expo/ui/swift-ui/modifiers';
import { createLiveActivity } from 'expo-widgets';

export interface LockProps {
  title: string; // 'Ride', 'Run' ...
  startMs: number; // virtual start: now minus the moving time, so the timer shows moving time
  paused: boolean;
  pausedText: string; // moving time when paused, e.g. '1:02:15'
  dist: string; // '23.41'
  distUnit: string; // 'km' or 'm'
  pace: string; // '28.4' or '5:12'
  paceUnit: string; // 'km/h' or '/km'
  next: string; // 'Turn left in 300 m', 'Off route', or ''
}

function MzansiGoLive(p: LockProps) {
  'widget';
  const coral = '#ff6b6b';
  const dim = '#888888';
  const time = p.paused
    ? <Text modifiers={[font({ size: 34, weight: 'bold' }), monospacedDigit(), foregroundStyle(dim)]}>{p.pausedText}</Text>
    : <Text date={new Date(p.startMs)} dateStyle="timer" modifiers={[font({ size: 34, weight: 'bold' }), monospacedDigit(), foregroundStyle('#f0f0f0')]} />;
  return {
    banner: (
      <VStack alignment="leading" spacing={4} modifiers={[padding({ all: 14 })]}>
        <HStack>
          <Text modifiers={[font({ size: 13, weight: 'heavy' }), foregroundStyle(coral)]}>{p.paused ? `${p.title.toUpperCase()} · PAUSED` : p.title.toUpperCase()}</Text>
          <Spacer />
          <Text modifiers={[font({ size: 13, weight: 'semibold' }), foregroundStyle(dim)]}>Mzansi Go</Text>
        </HStack>
        <HStack alignment="lastTextBaseline">
          {time}
          <Spacer />
          <Text modifiers={[font({ size: 26, weight: 'bold' }), monospacedDigit(), foregroundStyle(coral)]}>{p.dist}</Text>
          <Text modifiers={[font({ size: 13 }), foregroundStyle(dim)]}>{p.distUnit}</Text>
        </HStack>
        <HStack>
          <Text modifiers={[font({ size: 15, weight: 'semibold' }), monospacedDigit(), foregroundStyle('#f0f0f0')]}>{p.pace}</Text>
          <Text modifiers={[font({ size: 13 }), foregroundStyle(dim)]}>{p.paceUnit}</Text>
          <Spacer />
          <Text modifiers={[font({ size: 14, weight: 'bold' }), foregroundStyle(p.next.startsWith('Off') ? '#ffb020' : '#f0f0f0')]}>{p.next}</Text>
        </HStack>
      </VStack>
    ),
    compactLeading: <Text modifiers={[font({ size: 14, weight: 'bold' }), monospacedDigit(), foregroundStyle(coral)]}>{p.dist}</Text>,
    compactTrailing: p.paused
      ? <Text modifiers={[font({ size: 14 }), foregroundStyle(dim)]}>II</Text>
      : <Text date={new Date(p.startMs)} dateStyle="timer" modifiers={[font({ size: 14 }), monospacedDigit()]} />,
    minimal: <Text modifiers={[font({ size: 12, weight: 'bold' }), foregroundStyle(coral)]}>{p.dist}</Text>,
    expandedLeading: <Text modifiers={[font({ size: 22, weight: 'bold' }), monospacedDigit(), foregroundStyle(coral)]}>{`${p.dist} ${p.distUnit}`}</Text>,
    expandedTrailing: time,
    expandedBottom: <Text modifiers={[font({ size: 15, weight: 'semibold' })]}>{p.next || `${p.pace} ${p.paceUnit}`}</Text>,
  };
}

export default createLiveActivity<LockProps>('MzansiGoLive', MzansiGoLive);
