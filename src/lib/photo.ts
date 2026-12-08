// Profile photo. iPhone gives the app a NEW storage folder path after every reinstall/update, so a saved
// full path (file:///.../<old folder>/Documents/profile-123.jpg) stops working even though the photo is
// still there. We save only the file name and rebuild the path to the current Documents folder.
import { Directory, File, Paths } from 'expo-file-system';

const PROFILE = /^profile-\d+\.jpg$/;

const baseName = (s: string) => (s.split('/').pop() || '').split('?')[0];

/** The file name to store in settings (old full paths are cut down to their name). */
export const photoName = (stored: string) => baseName(stored || '');

/** A working file:// address for the saved photo, or '' when there is none. */
export function profilePhotoUri(stored: string): string {
  const name = photoName(stored);
  if (!name) return '';
  try {
    const f = new File(Paths.document, name);
    if (f.exists) return f.uri;
    // Name not found: fall back to the newest profile photo the app kept.
    const pics = new Directory(Paths.document).list()
      .filter((x): x is File => x instanceof File && PROFILE.test(x.name))
      .sort((a, b) => (a.name < b.name ? 1 : -1));
    return pics[0]?.uri ?? '';
  } catch {
    return '';
  }
}
