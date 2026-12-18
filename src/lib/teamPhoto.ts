import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';

/**
 * Lets you pick a square photo (for a team or your profile) and shrinks it to a 256 px JPEG data URI
 * (about 20 KB), small enough to keep in the row itself. Null if they cancel.
 */
export async function pickPhoto(): Promise<string | null> {
  const res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsEditing: true, aspect: [1, 1], quality: 1 });
  const asset = res.canceled ? null : res.assets[0];
  if (!asset) return null;
  const image = await ImageManipulator.manipulate(asset.uri).resize({ width: 256, height: 256 }).renderAsync();
  const out = await image.saveAsync({ format: SaveFormat.JPEG, compress: 0.72, base64: true });
  return out.base64 ? `data:image/jpeg;base64,${out.base64}` : null;
}

export const pickTeamPhoto = pickPhoto;
