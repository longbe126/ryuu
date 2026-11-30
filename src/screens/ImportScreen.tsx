// Import from Spotify or YouTube Music: paste a public playlist / album link, Ryuu looks up every song and
// builds a new playlist in the same order.
import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Keyboard, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../theme/ThemeProvider';
import { useContentInsets } from '../components/FloatingDock';
import { useT } from '../i18n';
import { useNav } from '../nav/Nav';
import { Chevron, Group, GROUP_COLORS, PageHeader, Row } from '../components/SettingsUI';
import { log } from '../data/applog';
import { addToPlaylist, createPlaylist, setPlaylistDescription } from '../data/db';
import { fetchSpotifyList, matchAll, type SpotifyList, type SpotifyTrack } from '../music/spotifyImport';
import { fetchYtmList, parseYtmLink } from '../music/ytmImport';
import { musicSupported } from '../music/lazy';

type ImportSummaryList = { name: string; total: number; trackCount: number; cut?: { at: number; waitSec?: number } };

type Step =
  | { s: 'idle' }
  | { s: 'reading' }
  | { s: 'matching'; list: SpotifyList; done: number; found: number }
  | { s: 'done'; list: ImportSummaryList; playlistId: string; added: number; repeats: { from: SpotifyTrack; same: string }[]; missing: SpotifyTrack[] }
  | { s: 'error'; msg: string };

export function ImportScreen() {
  const { theme } = useTheme();
  const t = useT();
  const pad = useContentInsets();
  const { push } = useNav();
  const { text, textSecondary, accent, onAccent, border, surface } = theme.colors;
  const pop = theme.style === 'pop';
  const [link, setLink] = useState('');
  const [step, setStep] = useState<Step>({ s: 'idle' });
  const gone = useRef(false);

  useEffect(() => {
    const a = Keyboard.addListener('keyboardDidShow', () => log('ui', 'import: bàn phím hiện'));
    const b = Keyboard.addListener('keyboardDidHide', () => log('ui', 'import: bàn phím ẩn'));
    return () => {
      gone.current = true;
      a.remove();
      b.remove();
      log('ui', `import: đóng trang (bàn phím ${Keyboard.isVisible() ? 'còn hiện' : 'đã ẩn'})`);
    };
  }, []);

  const busy = step.s === 'reading' || step.s === 'matching';

  const start = async () => {
    if (busy || !link.trim()) return;
    if (!musicSupported) return setStep({ s: 'error', msg: t('import.unsupported') });
    setStep({ s: 'reading' });
    const t0 = Date.now();

    // 1. Kiểm tra nếu là link YouTube Music / YouTube Playlist
    if (parseYtmLink(link)) {
      try {
        const ytmList = await fetchYtmList(link);
        if (gone.current) return;
        if (!ytmList) return setStep({ s: 'error', msg: t('import.badLink') });
        if (!ytmList.tracks.length) return setStep({ s: 'error', msg: t('import.empty') });

        const id = createPlaylist(ytmList.name);
        setPlaylistDescription(id, 'Imported from YouTube Music');

        const repeats: { from: SpotifyTrack; same: string }[] = [];
        const seen = new Map<string, string>();
        let added = 0;

        ytmList.tracks.forEach((tr) => {
          const first = seen.get(tr.id);
          if (first) {
            repeats.push({ from: { title: tr.title, artists: [tr.artist], duration: tr.duration ?? 0 }, same: first });
          } else {
            seen.set(tr.id, tr.title);
          }
          addToPlaylist(id, tr);
          added++;
        });

        log('music', `ytm import: "${ytmList.name}" added ${added} tracks (${repeats.length} repeats) in ${Math.round((Date.now() - t0) / 1000)}s`);
        setStep({
          s: 'done',
          list: { name: ytmList.name, total: ytmList.tracks.length, trackCount: ytmList.tracks.length },
          playlistId: id,
          added,
          repeats,
          missing: [],
        });
      } catch (e) {
        log('error', `ytm import: ${String(e)}`);
        if (!gone.current) setStep({ s: 'error', msg: t('import.badLink') });
      }
      return;
    }

    // 2. Ngược lại xử lý theo luồng Spotify có sẵn
    let list: SpotifyList | null = null;
    try {
      list = await fetchSpotifyList(link);
    } catch (e) {
      log('error', `spotify import: ${String(e)}`);
    }
    if (gone.current) return;
    if (!list) return setStep({ s: 'error', msg: t('import.badLink') });
    if (!list.tracks.length) return setStep({ s: 'error', msg: t('import.empty') });
    setStep({ s: 'matching', list, done: 0, found: 0 });
    const got = await matchAll(list.tracks, (done, found) => !gone.current && setStep({ s: 'matching', list: list!, done, found }), () => gone.current);
    if (gone.current) return;
    const id = createPlaylist(list.name);
    setPlaylistDescription(id, t('import.desc'));
    const missing: SpotifyTrack[] = [];
    const repeats: { from: SpotifyTrack; same: string }[] = [];
    const seen = new Map<string, string>();
    let added = 0;
    got.forEach((tr, i) => {
      if (!tr) return void missing.push(list!.tracks[i]);
      const first = seen.get(tr.id);
      if (first) repeats.push({ from: list!.tracks[i], same: first });
      else seen.set(tr.id, tr.title);
      addToPlaylist(id, tr);
      added++;
    });
    log('music', `spotify import: "${list.name}" added ${added}/${got.length} (${added - repeats.length} new, ${repeats.length} repeats, ${missing.length} not found)${list.cut ? ` · Spotify stopped at ${list.cut.at}, wait ${list.cut.waitSec ?? '?'}s` : ''} in ${Math.round((Date.now() - t0) / 1000)}s`);
    setStep({
      s: 'done',
      list: { name: list.name, total: list.total, trackCount: list.tracks.length, cut: list.cut },
      playlistId: id,
      added,
      repeats,
      missing,
    });
  };

  const openPlaylist = () => step.s === 'done' && push({ type: 'collection', source: 'local', kind: 'playlist', id: step.playlistId, title: step.list.name });

  return (
    <View style={{ flex: 1 }}>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingTop: pad.top + 8, paddingBottom: pad.bottom + pad.endPadding, paddingHorizontal: 16, width: '100%', maxWidth: 560, alignSelf: 'center' }}
      >
        <PageHeader title={t('import.title')} />
        <Text style={{ color: text, fontSize: 15, lineHeight: 22, marginTop: 10 }}>{t('import.body')}</Text>

        <Group label={t('import.link')} color={GROUP_COLORS.lime}>
          <View style={{ padding: 14, gap: 12 }}>
            <TextInput
              value={link}
              onChangeText={setLink}
              editable={!busy}
              placeholder="https://open.spotify.com/... hoặc music.youtube.com/playlist?list=..."
              placeholderTextColor={textSecondary}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              returnKeyType="go"
              onSubmitEditing={start}
              style={{ color: text, fontSize: 15, paddingHorizontal: 12, paddingVertical: 11, borderRadius: 12, borderWidth: pop ? 2 : 1, borderColor: pop ? '#111111' : border, backgroundColor: surface }}
            />
            <Pressable
              onPress={start}
              disabled={busy || !link.trim()}
              style={({ pressed }) => [
                { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingVertical: 12, borderRadius: 14, borderCurve: 'continuous', backgroundColor: accent, opacity: busy || !link.trim() ? 0.5 : 1, transform: [{ scale: pressed ? 0.97 : 1 }] },
                pop && { borderWidth: 2.5, borderColor: '#111111' },
              ]}
            >
              {busy ? <ActivityIndicator color={onAccent} /> : <Ionicons name="download-outline" size={18} color={onAccent} />}
              <Text style={{ color: onAccent, fontWeight: '800', fontSize: 15 }}>{t('import.go')}</Text>
            </Pressable>
          </View>
        </Group>

        {step.s === 'reading' && <Text style={{ color: textSecondary, marginTop: 16 }}>{t('import.reading')}</Text>}
        {step.s === 'error' && <Text style={{ color: '#E5484D', marginTop: 16, lineHeight: 20 }}>{step.msg}</Text>}

        {step.s === 'matching' && (
          <View style={{ marginTop: 18 }}>
            <Text style={{ color: text, fontWeight: '800', fontSize: 16 }} numberOfLines={1}>{step.list.name}</Text>
            <Text style={{ color: textSecondary, marginTop: 4 }}>{t('import.progress', { done: step.done, total: step.list.tracks.length, found: step.found })}</Text>
            <View style={{ height: 8, borderRadius: 4, backgroundColor: border, marginTop: 10, overflow: 'hidden' }}>
              <View style={{ width: `${(step.done / Math.max(1, step.list.tracks.length)) * 100}%`, height: '100%', backgroundColor: accent }} />
            </View>
          </View>
        )}

        {step.s === 'done' && (
          <>
            <Group label={t('import.result')} color={GROUP_COLORS.sky}>
              <Row first title={step.list.name} hint={t('import.summary', { added: step.added, total: step.list.trackCount })} onPress={openPlaylist} right={<Chevron />} />
              <Row title={t('import.new', { n: step.added - step.repeats.length })} />
              <Row title={t('import.repeats', { n: step.repeats.length })} />
              <Row title={t('import.notFound', { n: step.missing.length })} />
              {step.list.cut ? (
                <Row
                  title={step.list.cut.waitSec ? t('import.cutWait', { got: step.list.cut.at, h: Math.max(1, Math.round(step.list.cut.waitSec / 3600)) }) : t('import.cut', { got: step.list.cut.at })}
                />
              ) : (
                step.list.total > step.list.trackCount && <Row title={t('import.partial', { got: step.list.trackCount, total: step.list.total })} />
              )}
            </Group>
            {step.repeats.length > 0 && (
              <Group label={t('import.repeatList', { n: step.repeats.length })} color={GROUP_COLORS.yellow}>
                {step.repeats.map((r, i) => (
                  <Row key={i} first={i === 0} title={r.from.title} hint={t('import.sameAs', { title: r.same })} />
                ))}
              </Group>
            )}
            {step.missing.length > 0 && (
              <Group label={t('import.missing', { n: step.missing.length })} color={GROUP_COLORS.pink}>
                {step.missing.map((tr, i) => (
                  <Row key={i} first={i === 0} title={tr.title} hint={tr.artists.join(', ')} />
                ))}
              </Group>
            )}
          </>
        )}
      </ScrollView>
    </View>
  );
}