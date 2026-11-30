import { log } from '../data/applog';
import type { Track } from '../data/mock';
import { toTrack, ytmusic } from './lazy';

export type YtmKind = 'playlist' | 'album';
export type YtmList = {
  kind: YtmKind;
  id: string;
  name: string;
  tracks: Track[];
};

export function parseYtmLink(text: string): { kind: YtmKind; id: string } | null {
  const q = text.trim();
  if (!/youtube\.com|youtu\.be/i.test(q)) return null;

  // Album trên YouTube Music (browseId bắt đầu bằng MPRE)
  const albumMatch = q.match(/music\.youtube\.com\/browse\/(MPRE[A-Za-z0-9_-]+)/i);
  if (albumMatch) return { kind: 'album', id: albumMatch[1] };

  // Playlist trên YouTube Music hoặc YouTube thường (?list=PL..., ?list=OLAK..., ?list=RD...)
  const listMatch = q.match(/[?&]list=([A-Za-z0-9_-]+)/i);
  if (listMatch) {
    const rawId = listMatch[1];
    // Mã bắt đầu bằng OLAK thường là album trên YTM, nhưng getCollection('playlist', id) vẫn đọc tốt
    const cleanId = rawId.replace(/^VL/i, '');
    return { kind: 'playlist', id: cleanId };
  }

  return null;
}

export async function fetchYtmList(text: string): Promise<YtmList | null> {
  const ref = parseYtmLink(text);
  if (!ref) return null;

  const t0 = Date.now();
  const col = await ytmusic().getCollection(ref.kind, ref.id);
  const tracks = col.songs.map((s) => toTrack(s));
  const name = col.title || 'YouTube Music Playlist';

  log('music', `ytm import: "${name}" fetched ${tracks.length} tracks in ${Date.now() - t0}ms`);
  return {
    kind: ref.kind,
    id: ref.id,
    name,
    tracks,
  };
}