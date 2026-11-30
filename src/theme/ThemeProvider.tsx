import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { noteOrientation } from '../components/rotateEnter';
import { Appearance, useColorScheme, View } from 'react-native';
import { useScreenSize } from '../components/ScreenSize';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { markBackupDirty, themeBridge } from '../data/backup';
import { defaultTheme } from './defaultTheme';
import { AmbientPresetId, PRESETS, ThemePresetId } from './presets';
import { CoverTint, useCoverTint } from './coverTint';
import { smokePalette, SMOKE_TONES, type SmokeTone } from './smokeTones';
import { POP_LINES, POP_PATTERNS, POP_SHADOW_COLORS, POP_SHADOWS, POP_THEME_ORDER, POP_THEMES, popSystemTheme, setPopMode, type PopSettings } from './pop';
import { log as appLog } from '../data/applog';
import { Edge, HomeSection, LibraryLayout, MiniAnchor, Position, TabId, Theme, TrendingRange } from './types';
import { deviceCountry, deviceTrendingRegion } from './deviceRegion';

const STORAGE_KEY = 'ryuu:theme';

const POSITIONS: Position[] = [
  'bottom', 'top', 'left', 'right',
  'top-left', 'top-right', 'bottom-left', 'bottom-right',
];
const EDGES: Edge[] = ['top', 'bottom', 'left', 'right'];
const TABS: TabId[] = ['home', 'search', 'library', 'settings'];
const SECTIONS: HomeSection[] = ['myPlaylists', 'recent', 'trending', 'recommended', 'playlistPicks']; // saved 'feed' is dropped: it is Home's Community tab now
const RANGES: TrendingRange[] = ['week', 'month', 'year'];
const LANGS = ['vi', 'en'] as const;
const BG_TYPES = ['preset', 'image', 'video'] as const;
const clampN = (v: number, lo: number, hi: number, d: number) => (Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d);

// Màu luôn tính lại từ bộ màu đang chọn (không tin màu đã lưu, để đổi bảng màu trong code là app cập nhật theo)
function derive(t: Theme): Theme {
  // Bộ 'blue' cũ nay là 'ocean'
  const id = (t.preset as string) === 'blue' ? 'ocean' : t.preset;
  const preset: ThemePresetId = id in PRESETS ? id : defaultTheme.preset;
  // Khói màu: nền / thẻ / kính / màu nhấn theo dải màu đã chọn ('cover' thì withCover phủ màu ảnh bìa lên sau)
  const tone = t.effects?.smokeTone;
  const palette = preset === 'smoke' && tone && tone !== 'cover' ? { ...PRESETS.smoke, ...smokePalette(tone) } : PRESETS[preset];
  // Nền là ảnh/video: thẻ dùng màu trong suốt một phần để lộ nền phía sau (trông như kính, cuộn vẫn mượt)
  // Pop: its own flat palette (light or dark like the chosen preset); background media and effects are not drawn
  if (t.style === 'pop') {
    const pop = POP_THEMES[t.pop.theme] ?? POP_THEMES.paper;
    return { ...t, preset, colors: pop, background: { ...t.background, color: pop.bg } };
  }
  const media = t.background.type !== 'preset' && !!t.background.uri;
  const colors = { ...(media ? { ...palette, surface: palette.card } : palette), accentText: palette.accent };
  return { ...t, preset, colors, background: { ...t.background, color: palette.bg } };
}
// Bộ "Theo ảnh bìa": phủ màu lấy từ ảnh bìa bài đang phát lên bảng màu gốc
function withCover(t: Theme, tint: CoverTint | null): Theme {
  const smokeCover = t.preset === 'smoke' && t.effects.smokeTone === 'cover';
  if ((t.preset !== 'cover' && !smokeCover) || !tint || t.style === 'pop') return t;
  const media = t.background.type !== 'preset' && !!t.background.uri;
  const colors = { ...t.colors, ...tint, accentText: tint.accent ?? t.colors.accent, surface: media ? tint.card : tint.surface };
  return { ...t, colors, background: { ...t.background, color: tint.bg } };
}

// Bộ màu ứng với chế độ sáng/tối của điện thoại
export const systemPreset = (scheme: string | null | undefined): ThemePresetId => (scheme === 'light' ? 'light' : 'dark');

const LIBRARY_LAYOUTS: LibraryLayout[] = ['list', 'columns', 'covers2', 'covers3'];

// Bản lưu cũ có miniPlayer.position (8 vị trí cố định): đổi sang vị trí tự do theo viền
function migrate(saved: unknown): unknown {
  // Bản lưu từ trước khi có tuỳ chọn "Theo hệ thống": giữ nguyên bộ màu người dùng đã chọn
  if (isPlainObject(saved) && !('followSystem' in saved)) saved = { ...saved, followSystem: false };
  if (!isPlainObject(saved) || !isPlainObject(saved.miniPlayer)) return saved;
  const mp = saved.miniPlayer;
  if (mp.anchor || typeof mp.position !== 'string') return saved;
  const map: Record<string, MiniAnchor> = {
    bottom: { edge: 'bottom', t: 0.5 }, top: { edge: 'top', t: 0.5 },
    left: { edge: 'left', t: 0.5 }, right: { edge: 'right', t: 0.5 },
    'top-left': { edge: 'left', t: 0 }, 'top-right': { edge: 'right', t: 0 },
    'bottom-left': { edge: 'left', t: 1 }, 'bottom-right': { edge: 'right', t: 1 },
  };
  const anchor = map[mp.position];
  return anchor ? { ...saved, miniPlayer: { ...mp, anchor } } : saved;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

// Trộn bản đã lưu vào bản mặc định: thiếu trường thì lấy mặc định, sai kiểu thì bỏ.
// Nhờ vậy sau này thêm trường mới vào theme thì bản lưu cũ vẫn chạy được.
function merge<T>(base: T, saved: unknown): T {
  if (isPlainObject(base)) {
    const src = isPlainObject(saved) ? saved : {};
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(base)) {
      out[key] = merge((base as Record<string, unknown>)[key], src[key]);
    }
    return out as T;
  }
  if (Array.isArray(base)) return (Array.isArray(saved) ? saved : base) as T;
  return (typeof saved === typeof base ? saved : base) as T;
}

function sanitizePop(p: PopSettings): PopSettings {
  const d = defaultTheme.pop;
  const pick = <T,>(v: T, list: T[], dv: T) => (list.includes(v) ? v : dv);
  return {
    theme: pick(p.theme, POP_THEME_ORDER, d.theme),
    followSystem: !!p.followSystem,
    line: pick(p.line, POP_LINES, d.line),
    shadow: pick(p.shadow, POP_SHADOWS, d.shadow),
    shadowColor: pick(p.shadowColor, POP_SHADOW_COLORS, d.shadowColor),
    pattern: pick(p.pattern, POP_PATTERNS, d.pattern),
  };
}

// Chặn giá trị không hợp lệ (ví dụ file lưu bị sửa tay hoặc từ phiên bản cũ)
function sanitize(t: Theme): Theme {
  const d = defaultTheme;
  const items = t.dock.items.filter((i) => TABS.includes(i));
  // Giữ thứ tự đã lưu, bỏ khối lạ (bản cũ), thêm khối mới chưa có vào cuối
  const kept = t.home.sections.filter((s, i, a) => SECTIONS.includes(s) && a.indexOf(s) === i);
  const sections = kept.length ? [...kept, ...SECTIONS.filter((s) => !kept.includes(s))] : d.home.sections;
  return derive({
    ...t,
    background: {
      ...t.background,
      type: (BG_TYPES as readonly string[]).includes(t.background.type) ? t.background.type : 'preset',
      uri: typeof t.background.uri === 'string' ? t.background.uri : '',
      dim: clampN(t.background.dim, 0, 0.8, d.background.dim),
    },
    style: t.style === 'pop' ? 'pop' : 'glass',
    pop: sanitizePop(t.pop),
    glass: {
      blur: clampN(t.glass.blur, 0, 100, d.glass.blur),
      // 27/11: 'matte' was renamed to 'frost', and 'smoke' was removed (moved to 'frost')
      material: ['matte', 'smoke'].includes(t.glass.material as string) ? 'frost' : ['clear', 'frost', 'neon'].includes(t.glass.material as string) ? t.glass.material : d.glass.material,
      neon: typeof t.glass.neon === 'string' && /^(#[0-9a-fA-F]{6})?$/.test(t.glass.neon) ? t.glass.neon : '',
    },
    effects: {
      ...t.effects,
      meteorLevel: clampN(t.effects.meteorLevel ?? 1, 0, 3, 1),
      smokeTone: SMOKE_TONES.includes(t.effects.smokeTone as SmokeTone) ? t.effects.smokeTone : 'coffee',
      smokeSpeed: clampN(t.effects.smokeSpeed ?? 1, 0.3, 2, 1),
    },
    language: (LANGS as readonly string[]).includes(t.language) ? t.language : d.language,
    dock: {
      ...t.dock,
      position: POSITIONS.includes(t.dock.position) ? t.dock.position : d.dock.position,
      items: items.length ? items : d.dock.items,
      // dock bubble đã bỏ: ai đang dùng bubble chuyển sang kiểu Apple Music (gần nhất: tab gọn ở đáy)
      mode: (t.dock.mode as string) === 'bubble' || t.dock.mode === 'apple' ? 'apple' : t.dock.mode === 'ryuu' ? 'ryuu' : 'bar',
    },
    miniPlayer: {
      ...t.miniPlayer,
      anchor: {
        edge: EDGES.includes(t.miniPlayer.anchor.edge) ? t.miniPlayer.anchor.edge : d.miniPlayer.anchor.edge,
        t: Number.isFinite(t.miniPlayer.anchor.t) ? Math.max(0, Math.min(1, t.miniPlayer.anchor.t)) : d.miniPlayer.anchor.t,
      },
    },
    player: {
      lyricLook: (['glow', 'karaoke', 'bounce'] as const).includes(t.player.lyricLook) ? t.player.lyricLook : 'glow',
      look: t.player.look === 'vinyl' ? 'vinyl' : 'classic',
    },
    library: {
      ...t.library,
      layout: LIBRARY_LAYOUTS.includes(t.library.layout) ? t.library.layout : d.library.layout,
      order: t.library.order.filter((id) => typeof id === 'string'),
    },
    home: {
      ...t.home,
      sections,
      hidden: t.home.hidden.filter((s) => SECTIONS.includes(s)),
      trendingRange: RANGES.includes(t.home.trendingRange) ? t.home.trendingRange : d.home.trendingRange,
      trendingRegion: (['ZZ', 'VN', 'KR', 'US'] as const).includes(t.home.trendingRegion) ? t.home.trendingRegion : d.home.trendingRegion,
    },
  });
}

interface ThemeContextValue {
  theme: Theme;
  landscape: boolean; // màn hình đang nằm ngang
  setTheme: (t: Theme) => void;
  resetTheme: () => void;
  setDockPosition: (p: Position) => void;
  setDockLabels: (on: boolean) => void;
  setDockRimLight: (on: boolean) => void;
  setDockMode: (m: Theme['dock']['mode']) => void;
  setLyricLook: (l: Theme['player']['lyricLook']) => void;
  setPlayerLook: (l: NonNullable<Theme['player']['look']>) => void;
  setMiniPlayerAnchor: (a: MiniAnchor) => void;
  setMiniPlayerCollapsed: (c: boolean) => void;
  setMerged: (merged: boolean) => void;
  setLibraryLayout: (l: LibraryLayout) => void;
  setLibraryOrder: (ids: string[]) => void;
  setHome: (patch: Partial<Theme['home']>) => void;
  setLanguage: (l: Theme['language']) => void;
  setPreset: (id: ThemePresetId, followSystem?: boolean) => void;
  setBackground: (patch: Partial<Theme['background']>) => void;
  setGlassBlur: (blur: number) => void;
  setGlassMaterial: (m: 'clear' | 'frost' | 'neon') => void;
  setGlassNeon: (c: string) => void; // màu đèn neon ('' = màu nhấn theme)
  setStyle: (s: Theme['style']) => void; // Glass or Pop
  setPop: (patch: Partial<PopSettings>) => void; // Pop theme / look options
  setAmbient: (preset: AmbientPresetId, on: boolean) => void;
  setMeteorLevel: (level: number) => void;
  setSmokeTone: (tone: SmokeTone) => void;
  setSmokeSpeed: (speed: number) => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

// Màn hình ngang: dock luôn đứng dọc sát cạnh phải (không nằm trên / dưới vì màn ngang thấp),
// mini player tách khỏi dock, thu thành bong bóng ở góc dưới phải. Chỉ đổi lúc hiển thị, KHÔNG ghi vào cài đặt:
// xoay dọc lại thì mọi thứ về đúng như người dùng đã chỉnh
function orient(t: Theme, landscape: boolean): Theme {
  if (!landscape) return t;
  return {
    ...t,
    dock: t.dock.mode === 'bar' ? { ...t.dock, position: 'right' } : t.dock,
    miniPlayer: { ...t.miniPlayer, merged: false, collapsed: true },
  };
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const screen = useScreenSize();
  const landscape = screen.width > screen.height;
  noteOrientation(landscape); // ghi lúc vừa xoay → các màn trượt vào chỗ (rotateEnter.ts)
  // Người dùng mới (theo hệ thống): mở app lên đã đúng sáng/tối của điện thoại
  // New users: Trending starts on the phone's country (if it has a chart), otherwise Global
  const [theme, setThemeState] = useState<Theme>(() =>
    derive({ ...defaultTheme, preset: systemPreset(Appearance.getColorScheme()), home: { ...defaultTheme.home, trendingRegion: deviceTrendingRegion() } })
  );
  const [ready, setReady] = useState(false);

  // Đọc theme đã lưu khi mở app
  useEffect(() => {
    let alive = true;
    AsyncStorage.getItem(STORAGE_KEY)
      .then((raw) => {
        if (!raw || !alive) return;
        const saved = JSON.parse(raw);
        const t = sanitize(merge(defaultTheme, migrate(saved)));
        // Never picked a Trending region (saved before this setting existed): use the phone's country
        if (!saved?.home?.trendingRegion) t.home = { ...t.home, trendingRegion: deviceTrendingRegion() };
        appLog('ui', `device country: ${deviceCountry() ?? '?'} → trending ${t.home.trendingRegion}`);
        setThemeState(t);
      })
      .catch(() => {})
      .finally(() => {
        if (alive) setReady(true);
      });
    return () => {
      alive = false;
    };
  }, []);

  // "Theo hệ thống": điện thoại đổi sáng/tối (kể cả lúc app đang mở) thì đổi Light/Dark theo
  const scheme = useColorScheme();
  useEffect(() => {
    if (!theme.followSystem) return;
    const want = systemPreset(scheme);
    if (theme.preset !== want) setThemeState((t) => derive({ ...t, preset: want }));
  }, [scheme, theme.followSystem, theme.preset]);
  // Pop "Light / dark: follow the phone": Paper when the phone is light, Night when it is dark
  useEffect(() => {
    if (!theme.pop.followSystem) return;
    const want = popSystemTheme(scheme);
    if (theme.pop.theme !== want) setThemeState((t) => derive({ ...t, pop: { ...t.pop, theme: want } }));
  }, [scheme, theme.pop.followSystem, theme.pop.theme]);

  // Nhật ký: theme đang dùng lúc mở app (để biết theme nào khi dò giật lag)
  useEffect(() => {
    if (ready) appLog('ui', `theme: ${theme.style === 'pop' ? `pop ${theme.pop.theme} · ` : ''}${theme.preset}${theme.background.type !== 'preset' ? ` + nền ${theme.background.type}` : ''}`);
  }, [ready]); // eslint-disable-line react-hooks/exhaustive-deps

  // Lưu lại mỗi khi theme đổi (chờ 300ms để không ghi liên tục)
  useEffect(() => {
    if (!ready) return;
    const id = setTimeout(() => {
      AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(theme)).catch(() => {});
      markBackupDirty();
    }, 300);
    return () => clearTimeout(id);
  }, [theme, ready]);

  // Sao lưu theme cùng thư viện (src/data/backup.ts). Ảnh / video nền là file trong máy → cài lại là mất, nên khôi phục thì về nền thường
  const themeRef = useRef(theme);
  themeRef.current = theme;
  useEffect(() => {
    themeBridge.get = () => themeRef.current;
    themeBridge.set = (raw) => {
      try {
        const bg = raw?.background;
        if (bg && bg.type !== 'preset' && !(typeof bg.uri === 'string' && bg.uri.startsWith('http'))) raw = { ...raw, background: { ...bg, type: 'preset', uri: '' } };
        setThemeState(sanitize(merge(defaultTheme, migrate(raw))));
      } catch {}
    };
  }, []);

  const coverTint = useCoverTint();
  const value = useMemo<ThemeContextValue>(() => {
    const patchMini = (patch: Partial<Theme['miniPlayer']>) =>
      setThemeState((t) => ({ ...t, miniPlayer: { ...t.miniPlayer, ...patch } }));

    setPopMode(theme.style === 'pop', theme.colors, theme.pop);
    return {
      theme: orient(withCover(theme, coverTint), landscape),
      landscape,
      setTheme: setThemeState,
      resetTheme: () => setThemeState((t) => ({ ...defaultTheme, language: t.language })), // giữ ngôn ngữ đang chọn
      setDockPosition: (position) =>
        setThemeState((t) => ({ ...t, dock: { ...t.dock, position } })),
      setDockLabels: (labels) => setThemeState((t) => ({ ...t, dock: { ...t.dock, labels } })),
      setDockRimLight: (rimLight) => setThemeState((t) => ({ ...t, dock: { ...t.dock, rimLight } })),
      // Đổi sang Apple Music: mini player tách khỏi dock (dock đó có mini player riêng)
      setDockMode: (mode) => setThemeState((t) => ({ ...t, dock: { ...t.dock, mode }, miniPlayer: mode !== 'bar' ? { ...t.miniPlayer, merged: false } : t.miniPlayer })),
      setLyricLook: (lyricLook) => setThemeState((t) => ({ ...t, player: { ...t.player, lyricLook } })),
      setPlayerLook: (look) => setThemeState((t) => ({ ...t, player: { ...t.player, look } })),
      setMiniPlayerAnchor: (anchor) => patchMini({ anchor }),
      setMiniPlayerCollapsed: (collapsed) => patchMini({ collapsed }),
      setMerged: (merged) => patchMini({ merged }),
      setLibraryLayout: (layout) =>
        setThemeState((t) => ({ ...t, library: { ...t.library, layout } })),
      setLibraryOrder: (order) =>
        setThemeState((t) => ({ ...t, library: { ...t.library, order } })),
      setHome: (patch) => setThemeState((t) => ({ ...t, home: { ...t.home, ...patch } })),
      setLanguage: (language) => setThemeState((t) => ({ ...t, language })),
      // Chọn một bộ màu cụ thể thì thôi theo hệ thống; chọn "Theo hệ thống" thì followSystem = true
      setPreset: (preset, followSystem = false) => {
        appLog('ui', `đổi theme → ${preset}${followSystem ? ' (theo hệ thống)' : ''}`);
        setThemeState((t) => derive({ ...t, preset, followSystem }));
      },
      setBackground: (patch) => setThemeState((t) => derive({ ...t, background: { ...t.background, ...patch } })),
      setGlassBlur: (blur) => setThemeState((t) => ({ ...t, glass: { ...t.glass, blur: Math.max(0, Math.min(100, blur)) } })),
      setGlassMaterial: (material) => setThemeState((t) => ({ ...t, glass: { ...t.glass, material } })),
      setGlassNeon: (neon) => setThemeState((t) => ({ ...t, glass: { ...t.glass, neon } })),
      setPop: (patch) => {
        appLog('ui', `pop → ${JSON.stringify(patch)}`);
        setThemeState((t) => derive({ ...t, pop: { ...t.pop, ...patch } }));
      },
      setStyle: (style) => {
        appLog('ui', `style → ${style}`);
        setThemeState((t) => derive({ ...t, style }));
      },
      setAmbient: (preset, on) =>
        setThemeState((t) => ({ ...t, effects: { ...t.effects, ambient: { ...t.effects.ambient, [preset]: on } } })),
      setMeteorLevel: (level) => setThemeState((t) => ({ ...t, effects: { ...t.effects, meteorLevel: Math.max(0, Math.min(3, Math.round(level))) } })),
      // derive(): đổi dải màu thì bảng màu giao diện (nền, màu nhấn, kính) cũng đổi theo
      setSmokeTone: (smokeTone) => setThemeState((t) => derive({ ...t, effects: { ...t.effects, smokeTone } })),
      setSmokeSpeed: (speed) => setThemeState((t) => ({ ...t, effects: { ...t.effects, smokeSpeed: Math.max(0.3, Math.min(2, Math.round(speed * 100) / 100)) } })),
    };
  }, [theme, landscape, coverTint]);

  // Chờ đọc xong để không bị nháy từ giao diện mặc định sang giao diện đã lưu
  if (!ready) {
    return <View style={{ flex: 1, backgroundColor: defaultTheme.background.color }} />;
  }

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useTheme must be used inside ThemeProvider');
  return ctx;
}