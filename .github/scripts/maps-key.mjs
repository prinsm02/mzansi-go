// Puts the Google Maps Android key into app.json for this build only (never committed).
// No key: the app keeps androidMaps = false and Android draws routes on a plain card.
import { readFileSync, writeFileSync } from 'node:fs';

const key = (process.env.GOOGLE_MAPS_ANDROID_KEY || '').trim();
const j = JSON.parse(readFileSync('app.json', 'utf8'));
if (key) {
  j.expo.android.config = { ...(j.expo.android.config || {}), googleMaps: { apiKey: key } };
  j.expo.extra = { ...(j.expo.extra || {}), androidMaps: true };
  writeFileSync('app.json', JSON.stringify(j, null, 2) + '\n');
  console.log('Google Maps key added: Android shows Google Maps.');
} else {
  console.log('No Google Maps key secret: Android draws routes without a street map.');
}
