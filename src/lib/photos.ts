import { decode } from 'base64-arraybuffer';

import { supabase } from '@/lib/supabase';

const PHOTO_BUCKET = 'visit-photos';

/** Uploads a JPEG (base64) to Supabase Storage and returns its public link. */
export async function uploadPhoto(userId: string, base64: string): Promise<string> {
  const path = `${userId}/${Date.now()}-${Math.random().toString(36).slice(2, 10)}.jpg`;
  const { error } = await supabase.storage
    .from(PHOTO_BUCKET)
    .upload(path, decode(base64), { contentType: 'image/jpeg' });
  if (error) throw new Error('Photo upload failed: ' + error.message);
  return supabase.storage.from(PHOTO_BUCKET).getPublicUrl(path).data.publicUrl;
}
