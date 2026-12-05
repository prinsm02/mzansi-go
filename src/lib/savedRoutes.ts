// Saved routes (made in the route planner) and the route you are following right now.
// Stored only on this phone (never uploaded), so a home start point stays private.
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { PlanKind, PlanSport, RoadStyle, RoutePt } from './planner.ts';

export interface SavedRoute {
  id: string;
  name: string;
  sport: PlanSport;
  kind: PlanKind;
  style: RoadStyle;
  distanceM: number;
  ascentM: number;
  coords: RoutePt[];
  createdAt: number;
}

const KEY = 'mzansigo.routes.v1';
const ACTIVE = 'mzansigo.activeRoute.v1';

let routes: SavedRoute[] = [];
let active: SavedRoute | null = null;
let loaded = false;

export async function loadRoutes(): Promise<SavedRoute[]> {
  if (loaded) return routes;
  try {
    const r = await AsyncStorage.getItem(KEY);
    routes = r ? JSON.parse(r) : [];
    const a = await AsyncStorage.getItem(ACTIVE);
    active = a ? JSON.parse(a) : null;
  } catch {
    routes = [];
    active = null;
  }
  loaded = true;
  return routes;
}

export const getRoutes = () => routes;

export async function saveRoute(r: SavedRoute) {
  routes = [r, ...routes.filter((x) => x.id !== r.id)];
  await AsyncStorage.setItem(KEY, JSON.stringify(routes));
}

export async function deleteRoute(id: string) {
  routes = routes.filter((x) => x.id !== id);
  await AsyncStorage.setItem(KEY, JSON.stringify(routes));
}

/** The route shown as a guide line on the live screen. */
export const getActiveRoute = () => active;

export async function setActiveRoute(r: SavedRoute | null) {
  active = r;
  if (r) await AsyncStorage.setItem(ACTIVE, JSON.stringify(r));
  else await AsyncStorage.removeItem(ACTIVE);
}

export const KIND_LABEL: Record<PlanKind, string> = { loop: 'Loop', outback: 'Out & back', ab: 'A to B' };
