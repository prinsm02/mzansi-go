// Battery saver on the live screen (v1.5.1, 11 Dec 2026): the screen dims after 15 s without a touch and comes back
// to full brightness on a tap or a turn alert. The brightness the phone had is put back when you leave the screen,
// when the app goes to the background, and at the finish. The screen is the biggest battery user on a long ride.
import { useCallback, useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import * as Brightness from 'expo-brightness';

export const DIM_AFTER_MS = 15000;
export const DIM_LEVEL = 0.05;

export function useSaverDim(enabled: boolean, wakeKey: unknown) {
  const orig = useRef<number | null>(null);
  const dimmed = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const restore = useCallback(async () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    if (dimmed.current && orig.current != null) {
      dimmed.current = false;
      try { await Brightness.setBrightnessAsync(orig.current); } catch { /* optional */ }
    }
  }, []);

  const wake = useCallback(() => {
    if (!enabled) return;
    if (dimmed.current) restore();
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(async () => {
      try {
        if (AppState.currentState !== 'active') return;
        const now = await Brightness.getBrightnessAsync();
        if (now > DIM_LEVEL) orig.current = now;
        await Brightness.setBrightnessAsync(DIM_LEVEL);
        dimmed.current = true;
      } catch { /* optional */ }
    }, DIM_AFTER_MS);
  }, [enabled, restore]);

  useEffect(() => {
    if (!enabled) { restore(); return; }
    wake();
    const sub = AppState.addEventListener('change', (s) => { if (s !== 'active') restore(); else wake(); });
    return () => { sub.remove(); restore(); };
  }, [enabled]);

  // a turn alert, off route or back on route: light the screen up
  useEffect(() => { if (enabled && wakeKey) wake(); }, [wakeKey]);

  return wake;
}
