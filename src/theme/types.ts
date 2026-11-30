export type Position =
  | 'bottom' | 'top' | 'left' | 'right'
  | 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';
export type DockPosition = Position;

// Mini player nằm tự do dọc viền màn hình: cạnh nào + vị trí dọc theo cạnh đó (0 = đầu cạnh, 1 = cuối cạnh)
export type Edge = 'top' | 'bottom' | 'left' | 'right';
export interface MiniAnchor { edge: Edge; t: number }

export type TabId = 'home' | 'search' | 'library' | 'settings' | 'player';
// Các khối của Home (thứ tự trong home.sections = thứ tự hiển thị)
// 'feed' left Home's sections on 27/11: it is now Home's Community tab
export type HomeSection = 'myPlaylists' | 'recent' | 'trending' | 'recommended' | 'playlistPicks';
export type TrendingRange = 'week' | 'month' | 'year';
export type TrendingRegion = 'ZZ' | 'VN' | 'KR' | 'US'; // ZZ = toàn cầu (mã YouTube Music)
export type LibraryLayout = 'list' | 'columns' | 'covers2' | 'covers3';
// Dock dạng thanh hoặc kiểu Apple Music (dạng bubble góc dưới đã bỏ)
export type DockMode = 'bar' | 'apple' | 'ryuu'; // ryuu: thanh tab bo góc vuông + bong bóng mini player cố định + thanh Search nhỏ phía trên
export type _DockModeNote = never; // apple: kiểu Apple Music (thanh tab + nút tìm kiếm tròn + mini player viên thuốc)
export type Side = 'left' | 'right';
// Kiểu hiện lời bài hát: phát sáng (Apple Music), karaoke (tô dần theo nhạc), nảy chữ
export type LyricLook = 'glow' | 'karaoke' | 'bounce';
// Kiểu màn player: classic = ảnh bìa lớn (kiểu Spotify / Apple Music) · vinyl = đĩa than một góc (VinylPlayer)
export type PlayerLook = 'classic' | 'vinyl';
// Look of the whole app: glass (blur, the original Ryuu look) or pop (neo-brutalism: flat colours, thick outlines, no blur)
export type UiStyle = 'glass' | 'pop';

import type { Language } from '../i18n/strings';
import type { AmbientPresetId, Palette, ThemePresetId } from './presets';
import type { SmokeTone } from './smokeTones';
import type { PopSettings } from './pop';

// Nền của app: theo bộ màu, ảnh (cả GIF) hoặc video người dùng chọn
export type BackgroundType = 'preset' | 'image' | 'video';

export interface Theme {
  version: number;
  name: string;
  language: Language; // ngôn ngữ giao diện
  preset: ThemePresetId; // bộ màu đang dùng
  followSystem: boolean; // true: tự theo sáng/tối của điện thoại (Light ↔ Dark), preset được tính lại theo điện thoại
  // color: màu nền của bộ màu (tính tự động). uri: file ảnh/video ('' = chưa có). dim: độ tối phủ lên ảnh/video cho dễ đọc chữ (0..0.8)
  background: { type: BackgroundType; color: string; uri: string; dim: number };
  colors: Palette; // tính tự động từ preset, không tự sửa
  style: UiStyle; // Theme Studio → Default (glass) / Pop
  pop: PopSettings; // Pop's own theme + look options (glass keeps preset / glass / effects)
  glass: { blur: number; material?: 'clear' | 'frost' | 'neon'; neon?: string }; // độ mờ kính (0..100) + loại kính: Trong / Mờ / Neon; neon: màu đèn ('' = màu nhấn theme)
  // Hiệu ứng nền của từng bộ: tuyết rơi (Snow), lá rơi (Green), bong bóng + cá (Ocean), hạt cà phê (Latte)
  // meteorLevel: mật độ sao băng của bộ Mưa sao băng (0 = ít, 1 = vừa, 2 = nhiều, 3 = bão sao băng)
  // smokeTone: dải màu của bộ Khói màu · smokeSpeed: tốc độ khói (0.3 = rất chậm … 2 = nhanh)
  effects: { ambient: Record<AmbientPresetId, boolean>; meteorLevel?: number; smokeTone?: SmokeTone; smokeSpeed?: number };
  dock: {
    position: Position;
    items: TabId[];
    labels: boolean; // hiện chữ dưới icon (Trang chủ, Tìm kiếm...)
    rimLight?: boolean; // ánh sáng ở viền trên / dưới của tấm kính dock (mặc định bật)
    mode: DockMode;
    style: { background: string; radius: number; margin: number };
  };
  miniPlayer: {
    anchor: MiniAnchor;
    collapsed: boolean; // đang thu nhỏ thành bubble (chỉ còn ảnh album)
    merged: boolean;
    style: { background: string; rectRadius: number };
  };
  library: { layout: LibraryLayout; order: string[] };
  player: { lyricLook: LyricLook; look?: PlayerLook };
  home: { sections: HomeSection[]; hidden: HomeSection[]; trendingRange: TrendingRange; trendingRegion: TrendingRegion };
}