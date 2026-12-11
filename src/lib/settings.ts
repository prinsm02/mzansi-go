// App settings (chosen once in the start-up wizard, changeable in Settings). The GitHub token lives in the iOS Keychain.
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import type { Sport } from './geo.ts';

export interface AppEvent {
  id: string;
  name: string; // e.g. 'City Marathon'
  date: string; // YYYY-MM-DD
  kind: string; // Run / Bike / Swim / Triathlon / Other
}

export interface Settings {
  setupDone: boolean;
  sports: Sport[]; // which sports appear on the home screen
  defaultSport: Sport;
  showBigNumbers: boolean;
  showMap: boolean;
  voice: boolean;
  voiceEveryKmRun: number; // 1 = every km
  voiceEveryKmBike: number; // 5 = every 5 km
  voiceEveryMSwim: number; // 500 = every 500 m
  autoPause: boolean;
  keepScreenOn: boolean; // false = screen can lock, GPS keeps recording
  syncEnabled: boolean;
  githubRepo: string; // owner/name of the PRIVATE data repo
  bikeName: string;
  poolLengthM: number;
  weightKg: number; // for the calorie estimate
  name: string; // shown on the profile; empty until the user sets it
  events: AppEvent[]; // the user's own races and goals, stored only on this phone
  deletedEventIds: string[]; // events removed on the phone, so a sync does not bring them back
  photoUri: string; // FILE NAME of the profile photo in the app's Documents folder (never uploaded; see lib/photo.ts)
  home: { lat: number; lon: number } | null; // route planner start point; only on this phone, never uploaded
  avoidSpots: { lat: number; lon: number; r: number }[]; // places the route planner never uses; only on this phone
  avoidHotspots: boolean; // route planner keeps away from SAPS street-crime hotspots
  routeVoice: boolean; // following a route: "In 300 metres, turn left", off-route and back-on-route alerts (v1.5.0)
  routeBuzz: boolean; // following a route: buzzes for turns (2 = left, 3 = right) and off route (v1.5.0)
  routeServer: string; // own route server (https, ends in /brouter); empty = the app's default; public brouter.de is the fallback
  lockScreen: boolean; // live numbers on the lock screen while recording (v1.5.0)
  batterySaver: boolean; // v1.5.1: live screen dims after 15 s, light map, no second GPS, normal GPS mode
}

export const DEFAULTS: Settings = {
  setupDone: false,
  sports: ['run', 'bike', 'swim_open', 'swim_pool'],
  defaultSport: 'run',
  showBigNumbers: true,
  showMap: true,
  voice: true,
  voiceEveryKmRun: 1,
  voiceEveryKmBike: 5,
  voiceEveryMSwim: 500,
  autoPause: true,
  keepScreenOn: false,
  syncEnabled: false,
  githubRepo: '', // your-username/your-private-data-repo
  bikeName: '',
  poolLengthM: 25,
  weightKg: 70,
  name: '',
  events: [],
  deletedEventIds: [],
  photoUri: '',
  home: null,
  avoidSpots: [],
  avoidHotspots: true,
  routeVoice: true,
  routeBuzz: true,
  routeServer: '',
  lockScreen: true,
  batterySaver: true,
};

// Storage keys keep their first-version names on purpose: renaming them would wipe the
// settings and GitHub token already saved on the phone. Users never see them.
const KEY = 'ironman.settings.v1';
const TOKEN_KEY = 'ironman.github.token';

let cache: Settings = { ...DEFAULTS };
const listeners = new Set<(s: Settings) => void>();

export async function loadSettings(): Promise<Settings> {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    if (raw) cache = { ...DEFAULTS, ...JSON.parse(raw) };
    // The results repo was renamed iron-man-data -> mzansi-go-data (22 Nov 2026).
    if (/iron-man-data/i.test(cache.githubRepo || '')) {
      cache = { ...cache, githubRepo: cache.githubRepo.replace(/iron-man-data/i, 'mzansi-go-data') };
      await AsyncStorage.setItem(KEY, JSON.stringify(cache));
    }
  } catch {
    cache = { ...DEFAULTS };
  }
  return cache;
}

export const getSettings = () => cache;

export async function saveSettings(patch: Partial<Settings>): Promise<Settings> {
  cache = { ...cache, ...patch };
  await AsyncStorage.setItem(KEY, JSON.stringify(cache));
  listeners.forEach((l) => l(cache));
  return cache;
}

export function onSettings(l: (s: Settings) => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

export const getToken = () => SecureStore.getItemAsync(TOKEN_KEY);
export const setToken = (t: string) =>
  t ? SecureStore.setItemAsync(TOKEN_KEY, t.trim()) : SecureStore.deleteItemAsync(TOKEN_KEY);
