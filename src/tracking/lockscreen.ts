// Live numbers on the lock screen while recording (v1.5.0, 11 Dec 2026).
// iPhone: a Live Activity (src/live/LockScreenActivity.tsx). Android: one silent notification that is replaced with
// fresh numbers. Both are updated at most every 5 s (and at once when the state changes), and removed at the finish.
// Everything is optional: any failure just leaves the lock screen as it was.
import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import { getSettings } from '../lib/settings.ts';
import type { LockProps } from '../live/LockScreenActivity.tsx';

const NOTE_ID = 'mzansigo-live';
let activity: { update: (p: LockProps) => Promise<void>; end: (policy?: any, props?: LockProps) => Promise<void> } | null = null;
let last = 0;
let lastKey = '';
let androidReady = false;

async function androidSetup() {
  if (androidReady) return true;
  try {
    const perm = await Notifications.getPermissionsAsync();
    if (!perm.granted && (await Notifications.requestPermissionsAsync()).granted !== true) return false;
    await Notifications.setNotificationChannelAsync('live', {
      name: 'Live numbers', importance: Notifications.AndroidImportance.LOW, sound: null, vibrationPattern: null, enableVibrate: false, showBadge: false,
    });
    Notifications.setNotificationHandler({
      handleNotification: async () => ({ shouldShowBanner: false, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false }),
    });
    androidReady = true;
  } catch { return false; }
  return true;
}

/** Shows or updates the numbers. `force` = state changed (start, pause, resume, off route). */
export async function lockUpdate(p: LockProps, force = false) {
  if (!getSettings().lockScreen) return lockEnd();
  const now = Date.now();
  const key = `${p.paused}|${p.next}`;
  if (!force && key === lastKey && now - last < 5000) return;
  last = now;
  lastKey = key;
  try {
    if (Platform.OS === 'ios') {
      const Live = (await import('../live/LockScreenActivity.tsx')).default;
      if (!activity) activity = (Live.getInstances()[0] as any) ?? (Live.start(p) as any);
      else await activity.update(p);
    } else if (Platform.OS === 'android') {
      if (!(await androidSetup())) return;
      const time = p.paused ? `${p.pausedText} (paused)` : fmt(Math.max(0, now - p.startMs) / 1000);
      await Notifications.scheduleNotificationAsync({
        identifier: NOTE_ID,
        content: {
          title: `${p.title} · ${time} · ${p.dist} ${p.distUnit}`,
          body: [`${p.pace} ${p.paceUnit}`, p.next].filter(Boolean).join(' · '),
          sticky: true, autoDismiss: false, sound: false, priority: Notifications.AndroidNotificationPriority.LOW,
        },
        trigger: { channelId: 'live' } as any,
      });
    }
  } catch { /* lock screen numbers are optional */ }
}

export async function lockEnd() {
  lastKey = '';
  try {
    if (Platform.OS === 'ios') {
      const Live = (await import('../live/LockScreenActivity.tsx')).default;
      const all = activity ? [activity] : (Live.getInstances() as any[]);
      for (const a of all) await a.end('immediate');
    } else if (Platform.OS === 'android' && androidReady) {
      await Notifications.dismissNotificationAsync(NOTE_ID);
      await Notifications.cancelScheduledNotificationAsync(NOTE_ID);
    }
  } catch { /* optional */ }
  activity = null;
}

function fmt(s: number) {
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = Math.floor(s % 60);
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(x).padStart(2, '0')}` : `${m}:${String(x).padStart(2, '0')}`;
}
