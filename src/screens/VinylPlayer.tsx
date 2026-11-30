// Player kiểu "Đĩa than" (Cài đặt → Kiểu player → Đĩa than), dựng theo trang thử "Ryuu – Player Đĩa than":
//  - nền: gradient tách màu từ ảnh bìa (theme/coverGradient), loang trôi liên tục
//  - đĩa than khổng lồ có tâm ở góc trên trái màn hình, chỉ thấy một phần tư; nhãn giữa đĩa = ảnh bìa bài hát
//  - đang phát: nhãn xoay rất chậm (3 vòng/phút); dừng: trôi thêm một chút rồi đứng (có quán tính)
//    (rãnh đĩa là các vòng tròn đồng tâm nên xoay hay không nhìn như nhau → chỉ xoay ẢNH nhãn, rãnh vẽ bằng Skia, rất nhẹ máy)
//  - thanh thời gian cong theo rìa đĩa, kéo gần sát hai mép màn hình; số giờ cũng chạy theo đường cong; chạm / kéo dọc cung để tua
//  - cột trái: lời · hàng chờ · trộn · lặp; bên phải: âm lượng dọc
//  - giữa phía dưới (từ trên xuống): nghệ sĩ, tên bài, viên kính ( ❤️ | hiệu ứng ), 3 nút ◀◀ ▶ ▶▶ nằm ngang
// XEM LỜI (bấm nút lời, hoặc vuốt LÊN ở chỗ trống): đĩa vẫn xoay nhưng trượt lên đỉnh màn hình (tâm dời ra giữa, phía trên
// màn hình) → chỉ còn một vành cong ở trên cùng, quanh Dynamic Island, thấy chút ảnh bìa; thanh thời gian chạy theo đĩa và
// thành một cung cân đối ở giữa phía trên; lời trượt lên ở khoảng giữa. Phần dưới giữ nguyên. Vuốt XUỐNG → đĩa về chỗ cũ
// Mọi thứ đi theo một giá trị lp (0 = đĩa, 1 = lời) chạy trên luồng giao diện.
// XOAY NGANG: đĩa lớn bên trái (thanh thời gian cong dọc rìa phải của đĩa), nửa phải là tên bài + lời + nút (LandPanel);
// xoay máy thì đĩa trượt vào từ trái, nửa phải trượt vào từ phải
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, AppState, Image as RNImage, PanResponder, Platform, Pressable, StatusBar, StyleSheet, Text, View } from 'react-native';
import Animated, {
  cancelAnimation, Easing, makeMutable, withDelay, interpolate, interpolateColor, useAnimatedProps, useAnimatedReaction, useFrameCallback, useAnimatedStyle, useDerivedValue, useReducedMotion, useSharedValue, withRepeat, withSpring, withTiming, type SharedValue,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { GestureDetector, GestureStateManager, usePanGesture } from 'react-native-gesture-handler';
import { Canvas, Fill, Shader } from '@shopify/react-native-skia';
import Svg, { Circle as SvgCircle, Path as SvgPath } from 'react-native-svg';
import { smokeShader } from '../theme/effects/smoke';
import { discImage, discImageCached, discPad } from '../theme/effects/discImage';
import { markRender } from '../components/JankMonitor';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useCoverGradient, type CoverGradient } from '../theme/coverGradient';
import { useT } from '../i18n';
import { useProgress } from '../player/PlayerProvider';
import type { Track } from '../data/mock';
import { SmartImage } from '../components/Cover';
import { CloseZone, playerProgress, usePlayerTransition, vinylArt } from '../components/PlayerTransition';
import { PlayPauseGlyph, SkipGlyph, useBounce } from '../components/PlayerIcons';
import { useScreenSize } from '../components/ScreenSize';
import { useVinylFlags } from '../debug/vinylFlags';
import { log } from '../data/applog';

const ACCENT = '#E8C9A0';
const TEXT = '#F3EEE8';
const TEXT2 = 'rgba(255,255,255,0.68)';
const RPM = 3; // tốc độ xoay: chậm nhất
const LABEL = 0.84; // nhãn ảnh = 84% đường kính đĩa
const M = 14; // hai đầu thanh thời gian cách mép màn hình
const MOVE = { duration: 520, easing: Easing.bezier(0.25, 0.8, 0.25, 1) };
// chạm lên thanh thời gian: nút trượt tới chỗ chạm, chậm dần (không nảy)
const SEEK_GLIDE = { duration: 260, easing: Easing.bezier(0.23, 1, 0.32, 1) };

const fmt = (s: number) => `${Math.floor(Math.max(0, s) / 60)}:${String(Math.floor(Math.max(0, s) % 60)).padStart(2, '0')}`;

// (các hàm dùng trong worklet phải khai báo TRƯỚC worklet dùng chúng)
// Mở player: đĩa lăn từ mép trái vào góc của nó (thay cho ảnh bìa bay). 0 = còn ngoài mép trái, 1 = đã vào chỗ.
// Chạy RIÊNG bằng lò xo (~0,7s), bắt đầu ngay khi player bắt đầu mở — bản trước bám theo độ mở của player nên phần lớn
// quãng lăn rơi vào lúc màn player còn nhỏ / còn mờ → gần như không thấy (Tyson 20/11)
const discOpen = makeMutable(1);
const AnimatedSvgPath = Animated.createAnimatedComponent(SvgPath);
const AnimatedSvgCircle = Animated.createAnimatedComponent(SvgCircle);
const mix = (a: number, b: number, k: number) => {
  'worklet';
  return a + (b - a) * k;
};
// Thanh thời gian (SVG): cung tròn tâm (cx, cy) từ góc s0 tới góc s1 (radian, toạ độ màn hình y hướng xuống).
// Góc giảm dần (s1 < s0) = đi ngược chiều kim đồng hồ trên màn hình → cờ sweep 0
const svgArc = (cx: number, cy: number, rr: number, s0: number, s1: number) => {
  'worklet';
  const x0 = cx + rr * Math.cos(s0);
  const y0 = cy + rr * Math.sin(s0);
  const x1 = cx + rr * Math.cos(s1);
  const y1 = cy + rr * Math.sin(s1);
  const large = Math.abs(s1 - s0) > Math.PI ? 1 : 0;
  const sweep = s1 > s0 ? 1 : 0;
  return `M ${x0} ${y0} A ${rr} ${rr} 0 ${large} ${sweep} ${x1} ${y1}`;
};
// Số giờ: điểm trên đường chữ (bán kính rt) tại góc mix(ta, tb, k), xoay theo hướng đi của cung (góc giảm dần) → chân chữ
// nằm trên đường chữ, đầu chữ hướng vào tâm đĩa (giống TextPath của bản Skia)
const labelAt = (k: number, cx0: number, cx1: number, cy0: number, cy1: number, rt: number, ta: number, tb: number) => {
  'worklet';
  const th = mix(ta, tb, k);
  const x = mix(cx0, cx1, k) + rt * Math.cos(th);
  const y = mix(cy0, cy1, k) + rt * Math.sin(th);
  return { transform: [{ translateX: x }, { translateY: y }, { rotate: `${Math.atan2(-Math.cos(th), Math.sin(th))}rad` }] };
};

// Đổi bài: độ dời để đĩa khuất hẳn. Đang xem đĩa (lp 0): chéo về góc trên trái, đủ xa để cả vành (bán kính R) ra khỏi màn hình.
// Đang xem lời (lp 1): thẳng lên trên, qua khỏi mép trên
// Màn ngang: đĩa nằm bên trái → trượt thẳng sang trái cho khuất (sdx0 / sdy0 tính sẵn trong useGeo)
const swapDX = (sdx0: number, k: number) => {
  'worklet';
  return mix(sdx0, 0, k);
};
const swapDY = (sdy0: number, sdy1: number, k: number) => {
  'worklet';
  return mix(sdy0, sdy1, k);
};

// Hình học ở hai trạng thái (toạ độ màn hình):
//  0 (đĩa): tâm đĩa ở góc trên trái (0,0); cung thời gian từ mép trái (dưới) lên mép phải (trên)
//  1 (lời): tâm đĩa ở (W/2, rimY − R) → mép dưới của đĩa nằm ở rimY; cung thời gian cân đối hai bên, ngay dưới vành đĩa
// MÀN NGANG (land): đĩa lớn nằm bên trái, tâm ở giữa chiều cao, mép phải đĩa ở ~40% bề ngang; thanh thời gian cong chạy
// dọc rìa phải của đĩa (từ dưới lên). Không có trạng thái "xem lời" riêng (lời luôn ở nửa phải) → hai trạng thái trùng nhau
function useGeo(W: number, H: number, top: number, bottomInset: number) {
  return useMemo(() => {
    const SHORT = 0.125;
    const cut = (s: number, e: number) => [s + (e - s) * SHORT, e - (e - s) * SHORT] as const;
    if (W > H) {
      const R = Math.round(Math.min(H * 0.74, W * 0.36));
      const r = R + 18;
      const rt = r + 14;
      const cx0 = Math.round(W * 0.4 - R);
      const cy0 = H / 2;
      const th = Math.asin(Math.min(1, (H / 2 - M) / r));
      const tht = Math.asin(Math.min(1, (H / 2 - M) / rt));
      const [a0, a1] = cut(th, -th);
      const [ta0, ta1] = cut(tht, -tht);
      return {
        land: true,
        R, r, rt, rimY: 0,
        cx0, cy0, cx1: cx0, cy1: cy0,
        a0, a1, b0: a0, b1: a1,
        ta0, ta1, tb0: ta0, tb1: ta1,
        gx0a: 0, gx1a: 0, gx0b: 0, gx1b: 0,
        sdx0: -(cx0 + R + 40), sdy0: 0, sdy1: 0,
        panelL: cx0 + rt + 30, // nửa phải (tên bài, lời, nút) bắt đầu sau số giờ của thanh thời gian
        yLeft: 0, yRight: 0, yEnds1: 0, yLow1: 0,
      };
    }
    const R = Math.round(Math.min(W * 1.46, H - 270 - bottomInset * 0.5));
    const r = R + 18; // thanh thời gian: ngay ngoài rìa đĩa
    const rt = r + 14; // số giờ: ngoài thanh thời gian
    const rimY = top + 96;
    const half = (rr: number) => Math.asin(Math.min(1, (W / 2 - M) / rr));
    // Thanh thời gian dài 3/4 cung chạy hết bề ngang màn hình: cắt bớt đều hai đầu (mỗi đầu 1/8) — cut() ở đầu hàm
    const A0 = Math.acos(Math.min(1, M / r));
    const A1 = Math.acos(Math.min(1, (W - M) / r));
    const [a0, a1] = cut(A0, A1);
    const [b0, b1] = cut(Math.PI / 2 + half(r), Math.PI / 2 - half(r));
    const [ta0, ta1] = cut(Math.acos(Math.min(1, M / rt)), Math.acos(Math.min(1, (W - M) / rt)));
    const [tb0, tb1] = cut(Math.PI / 2 + half(rt), Math.PI / 2 - half(rt));
    const g = {
      land: false,
      R, r, rt, rimY,
      cx0: 0,
      cy0: 0,
      cx1: W / 2,
      cy1: rimY - R,
      // cung thời gian: [đầu bài, cuối bài] ở hai trạng thái (0 = xem đĩa, 1 = xem lời)
      a0, a1, b0, b1,
      // đường chữ số giờ
      ta0, ta1, tb0, tb1,
      // hoành độ hai đầu thanh ở hai trạng thái (vòng giả cắt đúng trong khoảng này)
      gx0a: r * Math.cos(a0),
      gx1a: r * Math.cos(a1),
      gx0b: W / 2 + r * Math.cos(b0),
      gx1b: W / 2 + r * Math.cos(b1),
      sdx0: -(R + 40) / Math.SQRT2,
      sdy0: -(R + 40) / Math.SQRT2,
      sdy1: -(rimY + 40),
      panelL: 0,
    };
    return {
      ...g,
      // vị trí các phần khác (cột icon, lời) vẫn tính theo cung đầy đủ như cũ → không xê dịch
      yLeft: r * Math.sin(A0),
      yRight: r * Math.sin(A1),
      yEnds1: g.cy1 + r * Math.sin(g.b0), // hai đầu cung lúc xem lời
      yLow1: g.cy1 + r, // điểm thấp nhất của cung lúc xem lời
    };
  }, [W, H, top, bottomInset]);
}
type Geo = ReturnType<typeof useGeo>;

export type VinylProps = {
  track: Track;
  isPlaying: boolean;
  loading: boolean;
  failed: boolean;
  duration: number;
  togglePlay: () => void;
  next: () => void;
  prev: () => void;
  seekTo: (s: number) => void;
  onClose: () => void;
  title: string;
  artist: string;
  icons: React.ReactNode; // cột trái: lời · hàng chờ · trộn · lặp (dựng ở NowPlayingScreen)
  like: React.ReactNode; // nút thích (trái viên kính)
  fx: React.ReactNode; // nút hiệu ứng âm thanh (phải viên kính)
  volume: React.ReactNode; // thanh âm lượng dọc
  lyricsOpen: boolean;
  setLyricsOpen: (v: boolean) => void;
  lyrics: React.ReactNode;
  /** bài không có lời (đã tìm xong, không thấy): khung lời trống không bắt chạm → vuốt xuống ở bất kỳ đâu phía trên cũng về
   *  mặt đĩa (vuốt thêm lần nữa mới thu về mini player) */
  noLyrics?: boolean;
  children?: React.ReactNode; // hàng chờ...
};

// memo: chỉ vẽ lại khi có prop thật sự đổi (các phần truyền vào đều được dựng sẵn bằng useMemo ở NowPlayingScreen)
export const VinylPlayer = React.memo(function VinylPlayer(p: VinylProps) {
  const win = useScreenSize();
  const W = win.width;
  const H = win.height;
  const insets = useSafeAreaInsets();
  const g = useGeo(W, H, insets.top, insets.bottom);
  const swipe = usePlayerTransition();
  const reduced = useReducedMotion();
  const { R } = g;
  const LR = R * LABEL;
  const land = g.land;

  // ---- đĩa ⇄ lời (màn ngang: đĩa luôn ở bên trái, lời ở nửa phải → không có trạng thái "đĩa trượt lên")
  const lp = useSharedValue(p.lyricsOpen && !land ? 1 : 0);
  useEffect(() => {
    lp.value = withTiming(p.lyricsOpen && !land ? 1 : 0, reduced ? { duration: 200 } : MOVE);
  }, [p.lyricsOpen, land]); // eslint-disable-line react-hooks/exhaustive-deps
  // (Xoay ngang tự mở lời / xoay dọc trả lại như cũ: nay tính ở VinylNowPlaying trong NowPlayingScreen.tsx, không đổi state ở đây nữa)
  const firstLand = useRef(true);
  // Hiệu ứng lúc xoay máy: đĩa trượt vào từ bên trái, phần còn lại (nửa phải / nút) trượt nhẹ từ bên phải và hiện dần.
  // Bố cục đổi ngay khung đầu tiên sau khi xoay (iOS đã xoay cả màn hình) → chỉ cần "đặt vào chỗ" cho êm, không giật cục
  const ori = useSharedValue(1);
  const roll = useSharedValue(0);
  useEffect(() => {
    if (firstLand.current) {
      firstLand.current = false;
      return;
    }
    if (reduced) return;
    // Lò xo hơi nảy: đĩa lăn quá chỗ một chút rồi dội về. Nhãn (ảnh bìa) quay thêm ~nửa vòng trong lúc lăn vào
    // (quãng lăn / bán kính) → nhìn như đĩa lăn thật chứ không chỉ trượt
    ori.value = 0;
    ori.value = withSpring(1, { damping: 14, stiffness: 150, mass: 0.9 });
    roll.value = -170;
    roll.value = withSpring(0, { damping: 16, stiffness: 120, mass: 1 });
  }, [land]); // eslint-disable-line react-hooks/exhaustive-deps
  // + lúc mở / đóng player: cả đĩa (và thanh thời gian bám theo đĩa) trượt từ ngoài mép trái vào góc
  const discIn = useAnimatedStyle(() => {
    const e = discOpen.value;
    return { opacity: Math.min(1, 0.35 + 0.65 * ori.value), transform: [{ translateX: (1 - ori.value) * -110 - (1 - e) * W * 0.6 }] };
  });
  useAnimatedReaction(
    () => playerProgress.value > 0.04,
    (up, was) => {
      if (!up || was !== false) return;
      if (reduced) {
        discOpen.value = 1;
        return;
      }
      discOpen.value = 0;
      discOpen.value = withDelay(60, withSpring(1, { damping: 18, stiffness: 110, mass: 1 }));
    }
  );
  const restIn = useAnimatedStyle(() => ({ opacity: Math.min(1, ori.value), transform: [{ translateX: (1 - ori.value) * 40 }] }));
  // Khung lời dựng SẴN (ẩn) ngay khi player hiện ra, lời cũng được tải sẵn (NowPlayingScreen) → vuốt lên là chữ có liền,
  // không còn khoảng "đang tải" / nháy lúc khung lời mới dựng và đo các dòng
  // ...nhưng dựng SAU khi player mở xong (~0,15s sau), không dựng ngay lúc bắt đầu mở: dựng cả trăm dòng chữ đúng lúc hiệu ứng
  // mở player đang chạy làm rớt khung (log 13/11 11:58: khựng 130–250ms ngay đầu mỗi lần mở player)
  const settled = swipe.active && !swipe.moving;
  const dbg = useVinylFlags(); // bảng dò lỗi (Cài đặt → Nhật ký)
  // App xuống NỀN (tắt màn hình / sang app khác): đóng băng hẳn phần hình của player — dừng xoay, dừng khói, gỡ hai khung Skia
  // (khói + thanh thời gian). Nghe nhạc nền không cần chúng, và không để thứ gì trong số đó chạy ngầm ngốn CPU (văng app 16:58:
  // iOS tắt app vì một luồng JavaScript dùng 84% CPU suốt 1 phút khi đang nghe nền)
  const [fg, setFg] = useState(AppState.currentState !== 'background');
  const fgRef = useRef(fg);
  useEffect(() => {
    const sub = AppState.addEventListener('change', (st) => {
      const on = st !== 'background';
      // ghi log NGOÀI hàm cập nhật state: React có thể gọi lại hàm đó nhiều lần → trước đây ra 5 dòng mở/đóng băng cùng 1ms
      if (fgRef.current !== on) {
        fgRef.current = on;
        log('ui', on ? 'đĩa than: mở băng (app lên lại)' : 'đĩa than: đóng băng khi xuống nền');
      }
      setFg(on);
    });
    return () => sub.remove();
  }, []);
  const [lyricsReady, setLyricsReady] = useState(false);
  // Dựng xong thì GIỮ LẠI khi đóng player (trước đây đóng là gỡ, mở lại là dựng lại cả khung lời → luồng JS đứng 1,3–1,7 giây
  // sau MỖI lần mở player, log 13/11 16:52)
  useEffect(() => {
    if (!settled || lyricsReady) return;
    const id = setTimeout(() => setLyricsReady(true), 150);
    return () => clearTimeout(id);
  }, [settled, swipe.active]); // eslint-disable-line react-hooks/exhaustive-deps
  const lyricsLive = fg && ((dbg.lyricsPre && lyricsReady) || p.lyricsOpen);

  // ---- Thanh thời gian: dò lỗi "mở player lên mất thanh"
  // Thanh bị gỡ khi app xuống nền (fg) và gắn lại lúc app lên lại — lúc đó player thường đang ẩn (display: none) nên vùng vẽ
  // Skia có thể dựng ở cỡ 0×0 và không tự vẽ lại. Nên: thanh nào được gắn lại trong lúc player ẩn thì khi mở player xong
  // dựng lại nó một lần (đổi key). Mỗi lần mở xong ghi 1 dòng tình trạng thanh để dò khi vẫn còn mất
  const [arcKey, setArcKey] = useState(0);
  const arcHidden = useRef(false);
  const arcSize = useRef({ w: 0, h: 0 });
  useEffect(() => {
    if (fg && !swipe.active) arcHidden.current = true;
  }, [fg]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!settled) return;
    const rebuilt = arcHidden.current;
    if (rebuilt) {
      arcHidden.current = false;
      setArcKey((k) => k + 1);
    }
    const id = setTimeout(() => {
      const { w, h } = arcSize.current;
      const why = !dbg.arc ? 'tắt trong bảng dò lỗi' : !fg ? 'đang gỡ (app ở nền)' : w < 1 || h < 1 ? `khung vẽ ${Math.round(w)}×${Math.round(h)}` : '';
      log(
        'ui',
        `thanh thời gian: ${why ? `KHÔNG hiện — ${why}` : `có · khung ${Math.round(w)}×${Math.round(h)}`}` +
          `${rebuilt ? ' · vừa dựng lại (đã gắn lúc player ẩn)' : ''} · ${p.isPlaying ? 'đang phát' : 'đang dừng'}` +
          ` · ${p.duration > 0 ? `dài ${Math.round(p.duration)}s` : 'chưa có độ dài'}${p.loading ? ' · đang tải' : ''}${land ? ' · ngang' : ''}`
      );
    }, 400);
    return () => clearTimeout(id);
  }, [settled]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- xoay nhãn: chạy trên luồng giao diện; tạm dừng lúc player đang phóng to / thu nhỏ hoặc đang ẩn
  const rot = useSharedValue(0);
  // Bắt đầu xoay đĩa / chạy khói trễ ~0,12s sau khi mở xong: đúng khung hình cuối của hiệu ứng mở, màn player vừa thôi là
  // "ảnh chụp" và phải vẽ thật lần đầu — dồn thêm khởi động xoay + khói vào đúng lúc đó làm khung cuối dài 60–90ms (log 16:52)
  // Hẹn 0,12s bằng Reanimated (luồng giao diện) chứ KHÔNG dùng setTimeout: log 21/11 16:53 — mở lại player lúc đang thu về,
  // setTimeout của luồng JS không chạy suốt ~11 giây → `late` kẹt ở false → đĩa không quay, nền khói đứng im dù đang phát.
  // Luồng giao diện vẫn chạy bình thường lúc đó, nên hẹn giờ trên đó rồi báo về JS (scheduleOnRN không cần hẹn giờ JS)
  const [late, setLate] = useState(settled);
  const lateSV = useSharedValue(0);
  useEffect(() => {
    cancelAnimation(lateSV);
    if (!settled) {
      lateSV.value = 0;
      setLate(false);
      return;
    }
    lateSV.value = 0;
    lateSV.value = withDelay(120, withTiming(1, { duration: 0 }, (done) => {
      if (done) scheduleOnRN(setLate, true);
    }));
    return () => cancelAnimation(lateSV);
  }, [settled]); // eslint-disable-line react-hooks/exhaustive-deps
  const spinning = p.isPlaying && late && fg && dbg.spin && !reduced;
  const visible = !swipe.moving && swipe.active;
  useEffect(() => {
    cancelAnimation(rot);
    const from = rot.value % 360;
    rot.value = from;
    if (spinning) {
      rot.value = withRepeat(withTiming(from + 360, { duration: 60000 / RPM, easing: Easing.linear }), -1, false);
    } else if (visible && !reduced) {
      // vừa bấm dừng: đĩa trôi thêm một đoạn ngắn rồi mới đứng
      rot.value = withTiming(from + 10, { duration: 1400, easing: Easing.out(Easing.cubic) });
    }
  }, [spinning]); // eslint-disable-line react-hooks/exhaustive-deps
  // Tyson 21/11: "có lúc mở player lên đĩa đứng chứ không quay". Chưa rõ nguyên nhân → mỗi lần mở xong ~0,8s kiểm tra:
  // ghi lý do đĩa đứng (nếu có), và nếu đáng lẽ phải quay mà góc xoay không đổi thì cho quay lại + ghi log để dò tiếp
  const spinNow = useRef({ spinning, playing: p.isPlaying, fg, spin: dbg.spin });
  spinNow.current = { spinning, playing: p.isPlaying, fg, spin: dbg.spin };
  useEffect(() => {
    if (!late) return;
    const r0 = rot.value;
    const id = setTimeout(() => {
      const { spinning, playing, fg, spin } = spinNow.current;
      const moved = Math.abs(rot.value - r0) > 0.5;
      if (spinning && !moved) {
        cancelAnimation(rot);
        const from = rot.value % 360;
        rot.value = withRepeat(withTiming(from + 360, { duration: 60000 / RPM, easing: Easing.linear }), -1, false);
        log('ui', 'đĩa: đáng lẽ đang quay mà đứng yên → cho quay lại');
      } else if (!spinning) {
        const why = !playing ? 'nhạc đang dừng' : !fg ? 'app ở nền' : !spin ? 'tắt trong bảng dò lỗi' : reduced ? 'máy bật Giảm chuyển động' : 'chưa mở xong';
        log('ui', `đĩa: đứng · vì ${why}`);
      }
    }, 800);
    return () => clearTimeout(id);
  }, [late]); // eslint-disable-line react-hooks/exhaustive-deps
  const run = late && fg && !reduced;

  // Báo cho hiệu ứng mở / đóng player (PlayerTransition) biết đang dùng đĩa than: ảnh bìa từ mini player chỉ mờ nhanh đi,
  // không bay vào nhãn nữa — đĩa tự lăn vào góc (discIn). Tyson 20/11: bìa bay vào nhãn nhìn chưa mượt
  useEffect(() => {
    vinylArt.on.value = 1;
    return () => {
      vinylArt.on.value = 0;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- đổi bài: đĩa cũ trượt đi rồi đĩa bài mới trượt vào (thanh thời gian đứng yên, nền + màu đổi dần cùng lúc)
  //  · đang xem đĩa: trượt chéo ra góc trên trái (khuất hẳn), đĩa mới trượt từ góc đó vào
  //  · đang xem lời: đĩa trượt lên khuất khỏi mép trên rồi trượt xuống lại
  // Đĩa đang trượt ra vẫn mang ảnh bài CŨ; khuất hẳn rồi mới đổi sang ảnh bài mới
  const sw = useSharedValue(0); // 0 = đĩa ở chỗ, 1 = đĩa đã khuất
  const [disc, setDisc] = useState({ id: p.track.id, thumb: p.track.thumb, color: p.track.color });
  const latest = useRef(disc);
  latest.current = { id: p.track.id, thumb: p.track.thumb, color: p.track.color };
  const commitDisc = () => setDisc(latest.current);
  useEffect(() => {
    if (p.track.id === disc.id) return;
    if (!visible || reduced) {
      cancelAnimation(sw);
      sw.value = 0;
      setDisc(latest.current);
      return;
    }
    sw.value = withTiming(1, { duration: 340, easing: Easing.bezier(0.4, 0, 0.9, 0.6) }, (done) => {
      if (done) scheduleOnRN(commitDisc);
    });
  }, [p.track.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (sw.value > 0.01) sw.value = withTiming(0, { duration: 520, easing: Easing.bezier(0.2, 0.8, 0.25, 1) });
  }, [disc.id]); // eslint-disable-line react-hooks/exhaustive-deps
  // ---- màu theo ảnh bìa: thanh thời gian + nút phát. Đổi bài thì màu chuyển dần sang màu mới (~0,7s)
  const grad = useCoverGradient(!dbg.coverColor ? null : p.track.thumb?.replace(/=(w\d+-h\d+|s\d+)/, '=w120-h120'));
  const accentTo = grad?.accent ?? ACCENT;
  const cFrom = useSharedValue(accentTo);
  const cTo = useSharedValue(accentTo);
  const cT = useSharedValue(1);
  const lastAccent = useRef(accentTo);
  useEffect(() => {
    if (lastAccent.current === accentTo) return;
    cFrom.value = lastAccent.current;
    cTo.value = accentTo;
    lastAccent.current = accentTo;
    cT.value = 0;
    cT.value = withTiming(1, { duration: 700, easing: Easing.inOut(Easing.cubic) });
  }, [accentTo]); // eslint-disable-line react-hooks/exhaustive-deps
  const accent = useDerivedValue(() => interpolateColor(cT.value, [0, 1], [cFrom.value, cTo.value]) as string);
  const playBg = useAnimatedStyle(() => ({ backgroundColor: accent.value }));

  const ctlBottom = insets.bottom + 12;
  const iconsTop = g.yLeft + 38;
  // Khung lời: từ ngay dưới cung thời gian tới sát cột icon; mép trên / dưới mờ dài (LyricsView fadeStops) nên không thấy khung
  const lyricsTop = g.yLow1 + 26;
  const lyricsStyle = useAnimatedStyle(() => ({
    opacity: interpolate(lp.value, [0.3, 1], [0, 1], 'clamp'),
    transform: [{ translateY: interpolate(lp.value, [0, 1], [90, 0]) }],
  }));

  // ---- cử chỉ ở chỗ trống: đang xem đĩa → vuốt LÊN mở lời (vuốt xuống vẫn là thu player, xem CloseZone);
  // đang xem lời → vuốt XUỐNG đưa đĩa về chỗ cũ
  // Cấu hình cử chỉ dựng MỘT lần (useMemo): trước đây mỗi lần màn player vẽ lại là tạo cấu hình mới → bộ nhận cử chỉ được
  // dựng lại trên luồng giao diện mỗi lần (nghi góp phần vào các lần giao diện khựng ~130ms ngay sau khi player vẽ lại)
  const setLyr = useRef(p.setLyricsOpen);
  setLyr.current = p.setLyricsOpen;
  const gest = useMemo(() => {
    const open = () => setLyr.current(true);
    const close = () => setLyr.current(false);
    return {
      up: {
        activeOffsetY: -12,
        failOffsetX: [-24, 24] as [number, number],
        onDeactivate: (e: { translationY: number; velocityY: number }) => {
          'worklet';
          if (e.translationY < -40 || e.velocityY < -500) scheduleOnRN(open);
        },
      },
      down: {
        activeOffsetY: 12,
        failOffsetX: [-24, 24] as [number, number],
        onDeactivate: (e: { translationY: number; velocityY: number }) => {
          'worklet';
          if (e.translationY > 40 || e.velocityY > 500) scheduleOnRN(close);
        },
      },
    };
  }, []);
  const up = usePanGesture(gest.up);
  const down = usePanGesture(gest.down);

  // ---- tua trên thanh thời gian cong: nằm CHUNG lớp chỗ trống với vuốt lên / xuống. Chạm xuống sát cung (±30) thì nhận ngay
  // (các cử chỉ vuốt bị huỷ); chạm chỗ khác thì bỏ qua ngay → vuốt xuống thu player / vuốt lên mở lời vẫn chạy ở MỌI chỗ trống,
  // kể cả khoảng trên tên nghệ sĩ và cạnh thanh âm lượng (trước đây một khung chữ nhật quanh cung chặn hết chỗ đó)
  const scrubSV = useSharedValue(-1);
  // posSV: vị trí nút tròn / phần đã phát đang VẼ (0..1), chạy hẳn trên luồng giao diện:
  //  - kéo: bám đúng ngón tay từng khung hình (trước đây đi vòng qua JS → trễ, giật)
  //  - chạm một cái: trượt nhẹ tới chỗ chạm (260ms, chậm dần)
  //  - đang phát: chạy đều giữa hai lần trình phát báo giờ (VinylArc)
  const posSV = useSharedValue(0);
  const dragSV = useSharedValue(0);
  const startSV = useSharedValue({ x: 0, y: 0 }); // chỗ ngón tay chạm xuống (để biết đã kéo hay chỉ chạm)
  // vừa tua: giữ nút ở chỗ mới tới khi trình phát báo đúng giờ mới (không bị giật lùi về giờ cũ một nhịp)
  const holdRef = useRef({ v: -1, t: 0 });
  const seekRef = useRef({ seekTo: p.seekTo, duration: p.duration });
  seekRef.current = { seekTo: p.seekTo, duration: p.duration };
  const seekGest = useMemo(() => {
    const { r, cx0, cy0, cx1, cy1, a0, a1, b0, b1 } = g;
    const hold = (v: number) => {
      holdRef.current = { v, t: Date.now() };
    };
    const commit = (v: number) => {
      const q = seekRef.current;
      hold(v);
      log('music', `thanh thời gian đĩa than: tua tới ${(v * q.duration).toFixed(1)}/${q.duration.toFixed(1)}s`);
      if (q.duration > 0) q.seekTo(v * q.duration);
    };
    const note = (msg: string) => log('music', `thanh thời gian đĩa than: ${msg}`);
    const drop = () => {
      hold(-1);
      log('music', 'thanh thời gian đĩa than: cử chỉ tua bị huỷ (không tua)');
    };
    const local = (x: number, y: number, k: number) => {
      'worklet';
      const lx = x - mix(cx0, cx1, k);
      const ly = y - mix(cy0, cy1, k);
      return { lx, ly, s: k > 0.5 ? b0 : a0, e: k > 0.5 ? b1 : a1 };
    };
    const raw = (x: number, y: number, k: number) => {
      'worklet';
      const l = local(x, y, k);
      return (Math.atan2(l.ly, l.lx) - l.s) / (l.e - l.s);
    };
    const at = (x: number, y: number, k: number) => {
      'worklet';
      return Math.max(0, Math.min(1, raw(x, y, k)));
    };
    // ngón tay đã thật sự kéo (>6px so với chỗ chạm) → nút bám thẳng theo tay, không còn trượt
    const move = (x: number, y: number) => {
      'worklet';
      if (scrubSV.value < 0) return; // không phải lần chạm trên thanh (hoặc đã nhấc tay)
      const st = startSV.value;
      if (!dragSV.value && Math.hypot(x - st.x, y - st.y) > 6) {
        dragSV.value = 1;
        scheduleOnRN(note, 'bắt đầu kéo');
      }
      if (!dragSV.value) return;
      const v = at(x, y, lp.value);
      scrubSV.value = v;
      posSV.value = v;
    };
    // kết thúc một lần chạm trên thanh: chỉ lần gọi ĐẦU TIÊN có tác dụng (scrubSV về -1 ngay)
    const finish = (canceled: boolean, v: number) => {
      'worklet';
      if (v < 0 || scrubSV.value < 0) return;
      scrubSV.value = -1;
      if (canceled) scheduleOnRN(drop);
      else scheduleOnRN(commit, v);
    };
    return {
      manualActivation: true,
      // Vuốt lên (mở lời) / vuốt xuống phải CHỜ cử chỉ tua thất bại mới được chạy. Trước đây kéo nút dọc theo cung (cung chạy
      // chéo nên tay đi lên / xuống) được hơn 12px là cử chỉ vuốt lên nhận luôn và huỷ cử chỉ tua → không giữ-kéo được
      block: [up, down],
      onTouchesDown: (e: { handlerTag: number; allTouches: { x: number; y: number }[] }) => {
        'worklet';
        const t0 = e.allTouches[0];
        const k = lp.value;
        const l = local(t0.x, t0.y, k);
        const q = raw(t0.x, t0.y, k);
        // sát cung (±30) VÀ trong đoạn thanh (dư ra một chút ở hai đầu cho dễ chạm)
        if (Math.abs(Math.hypot(l.lx, l.ly) - r) < 30 && q > -0.05 && q < 1.05) {
          const v = Math.max(0, Math.min(1, q));
          scrubSV.value = v;
          dragSV.value = 0;
          startSV.value = { x: t0.x, y: t0.y };
          posSV.value = withTiming(v, SEEK_GLIDE); // chạm: trượt nhẹ tới đó
          scheduleOnRN(hold, v);
          scheduleOnRN(note, `chạm ở ${Math.round(v * 100)}%`);
          GestureStateManager.activate(e.handlerTag);
        } else GestureStateManager.fail(e.handlerTag);
      },
      // Ngón tay di chuyển: đọc thẳng toạ độ chạm (onTouchesMove) — cùng hệ toạ độ với lúc chạm xuống. Log 03:00 cho thấy
      // onUpdate của cử chỉ không báo được lần kéo nào (chỉ có "chạm" rồi "tua", không có "bắt đầu kéo") → dùng cả hai
      onTouchesMove: (e: { allTouches: { x: number; y: number }[] }) => {
        'worklet';
        const t = e.allTouches[0];
        if (t) move(t.x, t.y);
      },
      onUpdate: (e: { x: number; y: number }) => {
        'worklet';
        move(e.x, e.y);
      },
      onDeactivate: (e: { canceled: boolean }) => {
        'worklet';
        const v = scrubSV.value;
        finish(e.canceled, v);
      },
      // Nhấc tay: tua NGAY tại đây (không chờ onDeactivate). Trước đây tua chỉ nằm ở onDeactivate; nếu nó không chạy / chạy
      // sau onFinalize (onFinalize xoá vị trí về -1 trước) thì không tua gì cả → nút trượt về chỗ đang phát
      onTouchesUp: () => {
        'worklet';
        finish(false, scrubSV.value);
      },
      onTouchesCancel: () => {
        'worklet';
        finish(true, scrubSV.value);
      },
      onFinalize: (e: { canceled: boolean }) => {
        'worklet';
        finish(e.canceled, scrubSV.value);
      },
    };
  }, [g, up, down]); // eslint-disable-line react-hooks/exhaustive-deps
  const seekA = usePanGesture(seekGest);
  const seekB = usePanGesture(seekGest);

  return (
    <View style={{ flex: 1 }}>
      <VinylBackdrop color={p.track.color} grad={grad} run={run} smoke={fg && dbg.smoke} />
      <StatusBar barStyle="light-content" />

      {/* Đĩa (chỉ để nhìn, không nhận chạm) */}
      <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, discIn]}>
        {dbg.disc && <DiscUnder g={g} lp={lp} sw={sw} />}
        {dbg.label && <VinylLabel id={disc.id} thumb={disc.thumb} color={disc.color} LR={LR} g={g} lp={lp} sw={sw} rot={rot} roll={roll} />}
        {dbg.disc && <DiscOver g={g} lp={lp} sw={sw} />}
        {/* vòng giả cắt theo bề ngang chỉ khớp với thanh nằm ngang của màn dọc */}
        {dbg.ghost && !land && <GhostArc g={g} lp={lp} sw={sw} W={W} H={H} />}
      </Animated.View>

      {/* Lớp nhận cử chỉ ở chỗ trống */}
      {p.lyricsOpen && !land ? (
        <GestureDetector key="down" gesture={down}>
          <View style={StyleSheet.absoluteFill}>
            <GestureDetector gesture={seekA}>
              <View style={StyleSheet.absoluteFill} />
            </GestureDetector>
          </View>
        </GestureDetector>
      ) : (
        <CloseZone key="up" waitFor={seekB}>
          <View style={StyleSheet.absoluteFill}>
            <GestureDetector gesture={up}>
              <View style={StyleSheet.absoluteFill}>
                <GestureDetector gesture={seekB}>
                  <View style={StyleSheet.absoluteFill} />
                </GestureDetector>
              </View>
            </GestureDetector>
          </View>
        </CloseZone>
      )}

      {fg && dbg.arc && (
        <Animated.View
          pointerEvents="none"
          style={[StyleSheet.absoluteFill, discIn]}
          onLayout={(e) => (arcSize.current = { w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}
        >
          <VinylArc key={arcKey} g={g} lp={lp} accent={accent} scrubSV={scrubSV} posSV={posSV} holdRef={holdRef} playing={p.isPlaying} duration={p.duration} loading={p.loading} failed={p.failed} />
        </Animated.View>
      )}

      {land && (
        <LandPanel p={p} g={g} W={W} insets={insets} lyricsLive={lyricsLive} playBg={playBg} style={restIn} />
      )}

      {!land && lyricsLive && (
        <Animated.View
          pointerEvents={p.lyricsOpen && !p.noLyrics ? 'auto' : 'none'}
          style={[{ position: 'absolute', top: lyricsTop, left: 20, right: 20, bottom: H - iconsTop + 2 }, lyricsStyle]}
        >
          {p.lyrics}
        </Animated.View>
      )}

      {!land && (
      <Animated.View pointerEvents="box-none" style={[StyleSheet.absoluteFill, restIn]}>
      <View style={[styles.grabberWrap, { top: insets.top + 4 }]} pointerEvents="box-none">
        <Pressable testID="player-close" onPress={p.onClose} hitSlop={14} style={{ paddingVertical: 8, paddingHorizontal: 24 }}>
          <View style={styles.grabber} />
        </Pressable>
      </View>

      {/* cột trái: thích · lời · hàng chờ · hiệu ứng */}
      <View style={[styles.icons, { left: 12 + insets.left, top: iconsTop }]}>{p.icons}</View>

      {/* âm lượng dọc bên phải */}
      <View style={[styles.vol, { right: 18 + insets.right, bottom: ctlBottom }]}>
        <Text style={styles.volSign}>+</Text>
        <View style={{ flex: 1, alignItems: 'center' }}>{p.volume}</View>
        <Text style={styles.volSign}>−</Text>
      </View>

      {/* nghệ sĩ + tên bài, canh giữa trên viên kính */}
      <View pointerEvents="none" style={[styles.info, { bottom: ctlBottom + 68 + 12 + PILL + 16 }]}>
        <Text numberOfLines={1} style={styles.artist}>{p.artist}</Text>
        <Text numberOfLines={1} style={styles.title}>{p.title}</Text>
      </View>

      {/* viên kính ( ❤️ | hiệu ứng ), ngay trên 3 nút */}
      <View style={[styles.ctlWrap, { bottom: ctlBottom + 68 + 12 }]} pointerEvents="box-none">
        <View style={styles.pill}>
          <Frost radius={PILL / 2} />
          <View style={styles.pillCell}>{p.like}</View>
          <View style={styles.pillSep} />
          <View style={styles.pillCell}>{p.fx}</View>
        </View>
      </View>

      {/* 3 nút nằm ngang, canh giữa */}
      <View style={[styles.ctlWrap, { bottom: ctlBottom }]} pointerEvents="box-none">
        <View style={styles.controls}>
          <Frost radius={22} />
          <Btn onPress={p.prev}>
            <SkipGlyph dir="back" size={26} color={TEXT} />
          </Btn>
          <Btn onPress={p.togglePlay} bg={playBg}>
            {p.loading ? <ActivityIndicator color="#1b1510" /> : <PlayPauseGlyph playing={p.isPlaying} size={28} color="#1b1510" />}
          </Btn>
          <Btn onPress={p.next}>
            <SkipGlyph dir="forward" size={26} color={TEXT} />
          </Btn>
        </View>
      </View>
      </Animated.View>
      )}

      {p.children}
    </View>
  );
});

const PILL = 46;

// ---- Nửa phải của màn NGANG: trên cùng là tên bài + 4 nút (lời · hàng chờ · trộn · lặp), giữa là lời bài hát (tắt lời thì
// tên bài to ở giữa), dưới cùng là viên kính ( ❤️ | hiệu ứng ) + 3 nút. Âm lượng: dùng nút cứng của máy (màn ngang thấp)
function LandPanel({
  p, g, W, insets, lyricsLive, playBg, style,
}: {
  p: VinylProps; g: Geo; W: number; insets: { top: number; bottom: number; left: number; right: number }; lyricsLive: boolean;
  playBg: ReturnType<typeof useAnimatedStyle>; style: ReturnType<typeof useAnimatedStyle>;
}) {
  const left = g.panelL;
  const right = W - Math.max(insets.right, 12) - 8;
  const showLyrics = p.lyricsOpen && !p.noLyrics;
  // đổi lời ⇄ tên bài to: mờ chéo nhẹ
  const lyrK = useSharedValue(showLyrics ? 1 : 0);
  useEffect(() => {
    lyrK.value = withTiming(showLyrics ? 1 : 0, { duration: 260, easing: Easing.bezier(0.23, 1, 0.32, 1) });
  }, [showLyrics]); // eslint-disable-line react-hooks/exhaustive-deps
  const lyrStyle = useAnimatedStyle(() => ({ opacity: lyrK.value, transform: [{ translateY: (1 - lyrK.value) * 18 }] }));
  const bigStyle = useAnimatedStyle(() => ({ opacity: 1 - lyrK.value, transform: [{ scale: 0.96 + 0.04 * (1 - lyrK.value) }] }));
  return (
    <Animated.View
      pointerEvents="box-none"
      style={[{ position: 'absolute', left, width: Math.max(0, right - left), top: 0, bottom: 0, paddingTop: Math.max(insets.top, 6), paddingBottom: Math.max(insets.bottom, 10) }, style]}
    >
      <View style={{ alignItems: 'center' }} pointerEvents="box-none">
        <Pressable testID="player-close" onPress={p.onClose} hitSlop={14} style={{ paddingVertical: 6, paddingHorizontal: 24 }}>
          <View style={styles.grabber} />
        </Pressable>
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }} pointerEvents="box-none">
        <View style={{ flex: 1, minWidth: 0 }} pointerEvents="none">
          <Animated.View style={lyrStyle}>
            <Text numberOfLines={1} style={styles.artist}>{p.artist}</Text>
            <Text numberOfLines={1} style={[styles.title, { fontSize: 20 }]}>{p.title}</Text>
          </Animated.View>
        </View>
        <View style={{ flexDirection: 'row' }}>{p.icons}</View>
      </View>
      <View style={{ flex: 1, marginTop: 4 }} pointerEvents="box-none">
        {lyricsLive && (
          <Animated.View pointerEvents={showLyrics ? 'auto' : 'none'} style={[StyleSheet.absoluteFill, lyrStyle]}>
            {p.lyrics}
          </Animated.View>
        )}
        <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { justifyContent: 'center' }, bigStyle]}>
          <Text numberOfLines={1} style={[styles.artist, { fontSize: 16 }]}>{p.artist}</Text>
          <Text numberOfLines={2} style={[styles.title, { fontSize: 30, textAlign: 'left' }]}>{p.title}</Text>
        </Animated.View>
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 12, marginTop: 6 }} pointerEvents="box-none">
        <View style={styles.pill}>
          <Frost radius={PILL / 2} />
          <View style={styles.pillCell}>{p.like}</View>
          <View style={styles.pillSep} />
          <View style={styles.pillCell}>{p.fx}</View>
        </View>
        <View style={styles.controls}>
          <Frost radius={22} />
          <Btn onPress={p.prev}>
            <SkipGlyph dir="back" size={24} color={TEXT} />
          </Btn>
          <Btn onPress={p.togglePlay} bg={playBg}>
            {p.loading ? <ActivityIndicator color="#1b1510" /> : <PlayPauseGlyph playing={p.isPlaying} size={26} color="#1b1510" />}
          </Btn>
          <Btn onPress={p.next}>
            <SkipGlyph dir="forward" size={24} color={TEXT} />
          </Btn>
        </View>
      </View>
    </Animated.View>
  );
}

// Kính tối hơn nền một chút. KHÔNG dùng lớp làm nhoè thật (BlurView): nền khói phía sau vốn đã mềm nên nhoè thêm nhìn gần như
// không khác, mà mỗi lớp nhoè phải tính lại MỖI khung hình vì nền khói luôn chuyển động — 3 lớp như vậy làm GPU quá tải, nhất là
// khi đang quay màn hình (iPhone vừa vẽ app vừa nén video). Thay bằng lớp tối trong + viền sáng mảnh ở mép trên
function Frost({ radius }: { radius: number }) {
  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, { borderRadius: radius, borderCurve: 'continuous', overflow: 'hidden', backgroundColor: 'rgba(8,8,14,0.32)' }]}>
      <View style={{ position: 'absolute', left: radius * 0.6, right: radius * 0.6, top: 0, height: StyleSheet.hairlineWidth, backgroundColor: 'rgba(255,255,255,0.28)' }} />
    </View>
  );
}

// Nền: khói màu tách từ ảnh bìa (theme/effects/smoke.ts), cuộn liên tục với nhịp vừa phải. Đổi bài: màu khói chuyển dần (~1s)
const SMOKE_DIV = 5; // vẽ ở 1/5 kích thước rồi phóng to
const FALLBACK: number[][] = [
  [0.16, 0.2, 0.4],
  [0.45, 0.3, 0.6],
  [0.2, 0.42, 0.62],
  [0.1, 0.12, 0.24],
];
// Màu dự phòng cho nền khói từ một màu hex (#RRGGBB): màu đó + 3 biến thể đậm / nhạt
function fromColor(hex?: string): number[][] | null {
  const m = hex ? /^#?([0-9a-f]{6})/i.exec(hex) : null;
  if (!m) return null;
  const n = parseInt(m[1], 16);
  const c = [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
  const k = (f: number) => c.map((v) => Math.min(1, v * f));
  return [k(0.9), k(1.35), k(0.6), k(0.35)];
}
const VinylBackdrop = React.memo(function VinylBackdrop({ color, grad, run, smoke }: { color?: string; grad: CoverGradient | null; run: boolean; smoke: boolean }) {
  const win = useScreenSize();
  const effect = useMemo(() => smokeShader(), []);
  const cw = Math.ceil(win.width / SMOKE_DIV);
  const ch = Math.ceil(win.height / SMOKE_DIV);
  // đồng hồ 30 khung / giây, chỉ chạy khi player đang hiện
  const time = useSharedValue(0);
  const last = useSharedValue(0);
  const clock = useFrameCallback((f) => {
    'worklet';
    const d = f.timeSincePreviousFrame ?? 0;
    last.value += d;
    if (last.value >= 33) {
      time.value += last.value / 1000;
      last.value = 0;
    }
  }, false);
  useEffect(() => {
    clock.setActive(run && smoke);
  }, [run, smoke]); // eslint-disable-line react-hooks/exhaustive-deps
  // 4 màu: nền tối của màu chính, rồi 3 màu nổi bật
  const target = useMemo(() => {
    // chưa / không tính được màu ảnh bìa: dựng từ màu riêng của bài (track.color) để nền vẫn đổi theo bài mới
    const c = grad?.rgb?.length ? grad.rgb : fromColor(color) ?? FALLBACK;
    const g = (i: number) => c[i % c.length];
    return [g(0).map((v) => v * 0.42), g(1), g(0), g(2)].flat();
  }, [grad, color]);
  const from = useSharedValue(target);
  const to = useSharedValue(target);
  const k = useSharedValue(1);
  const shown = useRef(target);
  useEffect(() => {
    if (shown.current === target) return;
    // chuyển từ màu đang hiện (tính đúng chỗ đang dở nếu đổi bài liên tiếp)
    const kk = k.value;
    from.value = from.value.map((v, i) => v + (to.value[i] - v) * kk);
    to.value = target;
    shown.current = target;
    k.value = 0;
    k.value = withTiming(1, { duration: 1000, easing: Easing.inOut(Easing.cubic) });
  }, [target]); // eslint-disable-line react-hooks/exhaustive-deps
  const uniforms = useDerivedValue(() => {
    const a = from.value;
    const b = to.value;
    const m = (i: number) => a[i] + (b[i] - a[i]) * k.value;
    return {
      res: [cw, ch],
      time: time.value,
      c0: [m(0), m(1), m(2)],
      c1: [m(3), m(4), m(5)],
      c2: [m(6), m(7), m(8)],
      c3: [m(9), m(10), m(11)],
    };
  });
  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, { overflow: 'hidden', backgroundColor: color || '#1a1820' }]}>
      {effect && smoke && (
        <Canvas
          style={{
            position: 'absolute',
            width: cw,
            height: ch,
            left: (win.width - cw) / 2,
            top: (win.height - ch) / 2,
            transform: [{ scale: SMOKE_DIV * 1.02 }],
          }}
        >
          <Fill>
            <Shader source={effect} uniforms={uniforms} />
          </Fill>
        </Canvas>
      )}
      {/* tối nhẹ để chữ trắng luôn đọc được */}
      <View style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(0,0,0,0.18)' }]} />
    </View>
  );
});

// Nhãn giữa đĩa = ảnh bìa, xoay. Tách riêng + memo: màn player vẽ lại (vài lần mỗi giây khi đang phát) không đụng tới ảnh to này.
// KHÔNG bọc khung cắt (overflow: hidden): lớp ~1000 điểm vừa bị cắt tròn vừa xoay thì iPhone phải vẽ lại cả lớp mỗi khung hình
const VinylLabel = React.memo(function VinylLabel({
  id, thumb, color, LR, g, lp, sw, rot, roll,
}: { id: string; thumb?: string; color?: string; LR: number; g: Geo; lp: SharedValue<number>; sw: SharedValue<number>; rot: SharedValue<number>; roll: SharedValue<number> }) {
  const { cx0, cy0, cx1, cy1, sdx0, sdy0, sdy1 } = g;
  const style = useAnimatedStyle(() => ({
    transform: [
      { translateX: mix(cx0, cx1, lp.value) + swapDX(sdx0, lp.value) * sw.value },
      { translateY: mix(cy0, cy1, lp.value) + swapDY(sdy0, sdy1, lp.value) * sw.value },
      // lăn vào lúc mở player: nhãn quay ngược thêm ~200° rồi về đúng góc → nhìn như đĩa lăn chứ không chỉ trượt
      { rotate: `${rot.value + roll.value - 240 * (1 - discOpen.value)}deg` },
    ],
  }));
  // đổi bài: nhãn mờ đi rồi hiện ảnh mới
  const fade = useSharedValue(1);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    fade.value = 0.25;
    fade.value = withTiming(1, { duration: 380, easing: Easing.out(Easing.cubic) });
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  const fadeStyle = useAnimatedStyle(() => ({ opacity: fade.value }));
  const imgStyle = useMemo(() => ({ width: LR * 2, height: LR * 2, borderRadius: LR }), [LR]);
  return (
    <Animated.View style={[{ position: 'absolute', left: -LR, top: -LR, width: LR * 2, height: LR * 2 }, style]}>
      <View style={[StyleSheet.absoluteFill, { borderRadius: LR, backgroundColor: color || '#333' }]} />
      {!!thumb && (
        <Animated.View style={[StyleSheet.absoluteFill, fadeStyle]}>
          <SmartImage url={thumb} size={1200} style={imgStyle} />
        </Animated.View>
      )}
    </Animated.View>
  );
});

// bg (nút phát): màu nhấn hơi trong (thấy nhẹ nền khói phía sau) + viền sáng mảnh
function Btn({ onPress, bg, children }: { onPress: () => void; bg?: ReturnType<typeof useAnimatedStyle>; children: React.ReactNode }) {
  const b = useBounce();
  return (
    <Pressable onPress={onPress} onPressIn={b.onPressIn} onPressOut={b.onPressOut} hitSlop={6}>
      <Animated.View style={[styles.btn, b.style]}>
        {bg && (
          <>
            <Animated.View style={[StyleSheet.absoluteFill, { borderRadius: 16, borderCurve: 'continuous', opacity: 0.86 }, bg]} />
            <View style={[StyleSheet.absoluteFill, { borderRadius: 16, borderCurve: 'continuous', borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(255,255,255,0.35)' }]} />
          </>
        )}
        {children}
      </Animated.View>
    </Pressable>
  );
}

// Đĩa vẽ bằng các View thường (vòng tròn có viền), KHÔNG dùng khung Skia nữa:
//  - lúc mở / thu nhỏ player, màn player được "chụp thành ảnh" cho mượt — khung Skia không được chụp vào → đĩa biến mất suốt
//    lúc chuyển rồi bật hiện lại (giật, thấy rõ khi quay màn hình); View thường thì được chụp bình thường
//  - không còn lỗi khung Skia dựng lúc ẩn bị trống (trước phải dựng lại mỗi lần mở player)
//  - viền tròn do hệ thống vẽ, không tốn ảnh to, GPU nhẹ hơn hai khung Skia toàn màn hình
// Cả khối dời theo lp (đĩa ⇄ lời) và sw (đổi bài) giống nhãn ảnh
function useDiscStyle(g: Geo, lp: SharedValue<number>, sw: SharedValue<number>) {
  const { cx0, cy0, cx1, cy1, sdx0, sdy0, sdy1 } = g;
  return useAnimatedStyle(() => ({
    transform: [
      { translateX: mix(cx0, cx1, lp.value) + swapDX(sdx0, lp.value) * sw.value },
      { translateY: mix(cy0, cy1, lp.value) + swapDY(sdy0, sdy1, lp.value) * sw.value },
    ],
  }));
}
// vòng tròn tâm (0,0) bán kính r
const ring = (r: number, extra: object) => ({ position: 'absolute' as const, left: -r, top: -r, width: r * 2, height: r * 2, borderRadius: r, ...extra });

// Mặt đĩa + rãnh — nằm dưới nhãn ảnh: MỘT ảnh vẽ sẵn (theme/effects/discImage). Chưa có ảnh (lần đầu, đang vẽ) thì tạm
// một hình tròn đen
const DiscUnder = React.memo(function DiscUnder({ g, lp, sw }: { g: Geo; lp: SharedValue<number>; sw: SharedValue<number> }) {
  const { R } = g;
  const style = useDiscStyle(g, lp, sw);
  const [uri, setUri] = useState(() => discImageCached(R));
  useEffect(() => {
    let alive = true;
    const id = setTimeout(() => discImage(R).then((u) => alive && u && setUri(u)), uri ? 0 : 1200);
    return () => {
      alive = false;
      clearTimeout(id);
    };
  }, [R]); // eslint-disable-line react-hooks/exhaustive-deps
  const S = R + discPad;
  return (
    <Animated.View pointerEvents="none" style={[{ position: 'absolute', left: 0, top: 0, width: 0, height: 0 }, style]}>
      {uri ? (
        <RNImage source={{ uri }} fadeDuration={0} style={{ position: 'absolute', left: -S, top: -S, width: S * 2, height: S * 2 }} />
      ) : (
        <View style={ring(R, { backgroundColor: '#0b0b0c' })} />
      )}
    </Animated.View>
  );
});

// Viền tối quanh nhãn + lỗ tâm — nằm trên nhãn ảnh (đứng yên, không xoay)
// ghost: lúc player chưa mở xong (đang mở / thu nhỏ / đang ẩn) vẽ thêm vòng thanh thời gian bằng View — thanh thời gian thật là
// khung Skia, không được chụp vào ảnh lúc chuyển nên sẽ biến mất rồi hiện lại
const DiscOver = React.memo(function DiscOver({ g, lp, sw }: { g: Geo; lp: SharedValue<number>; sw: SharedValue<number> }) {
  const { R } = g;
  const LR = R * LABEL;
  const style = useDiscStyle(g, lp, sw);
  return (
    <Animated.View pointerEvents="none" style={[{ position: 'absolute', left: 0, top: 0, width: 0, height: 0 }, style]}>
      <View style={ring(LR + 3, { borderWidth: 3.5, borderColor: '#0b0b0b' })} />
      <View style={ring(LR + 4, { borderWidth: 1, borderColor: 'rgba(255,255,255,0.08)' })} />
      <View style={ring(11, { backgroundColor: '#6d6862' })} />
      <View style={ring(7.5, { backgroundColor: '#c9c3bb' })} />
      <View style={ring(5, { backgroundColor: '#050505' })} />
    </Animated.View>
  );
});

// Vòng thanh thời gian GIẢ (View thường): lúc chuyển cảnh, cả player được chụp thành ảnh mà ảnh chụp không có phần vẽ bằng
// Skia → vòng giả thay chỗ cho đường ray của thanh thời gian. Luôn nằm sẵn, chỉ hiện khi player chưa mở hẳn (đọc thẳng độ mở
// player trên luồng giao diện: dựng mới đúng lúc bắt đầu thu player thì khựng 60–75ms khung đầu).
// Vòng tròn đủ thì dài hơn thanh thật → lúc kéo player xuống thấy thanh "dãn ra hai bên". Thanh thật luôn chạy từ x = M tới
// x = W − M (cả khi xem đĩa lẫn khi xem lời) → cắt vòng giả đúng trong dải đó là trùng khít với thanh thật
const GhostArc = React.memo(function GhostArc({ g, lp, sw, W, H }: { g: Geo; lp: SharedValue<number>; sw: SharedValue<number>; W: number; H: number }) {
  const style = useDiscStyle(g, lp, sw);
  const { gx0a, gx0b, gx1a, gx1b } = g;
  const clip = useAnimatedStyle(() => {
    const k = lp.value;
    const l = mix(gx0a, gx0b, k);
    return { left: l, width: Math.max(0, mix(gx1a, gx1b, k) - l), opacity: playerProgress.value > 0.995 ? 0 : 1 };
  });
  const back = useAnimatedStyle(() => ({ left: -mix(gx0a, gx0b, lp.value) }));
  return (
    <Animated.View pointerEvents="none" style={[{ position: 'absolute', top: 0, height: H, overflow: 'hidden' }, clip]}>
      <Animated.View style={[{ position: 'absolute', top: 0, width: W, height: H }, back]}>
        <Animated.View style={[{ position: 'absolute', left: 0, top: 0, width: 0, height: 0 }, style]}>
          <View style={ring(g.r + 1.5, { borderWidth: 3, borderColor: 'rgba(255,255,255,0.18)' })} />
        </Animated.View>
      </Animated.View>
    </Animated.View>
  );
});

// Thanh thời gian cong: chỉ phần này đọc thời gian đã phát (đổi vài lần mỗi giây). Đi theo đĩa khi chuyển sang lời
const VinylArc = React.memo(function VinylArc({
  g, lp, accent, scrubSV, posSV, holdRef, playing, duration, loading, failed,
}: {
  g: Geo; lp: SharedValue<number>; accent: SharedValue<string>; scrubSV: SharedValue<number>; posSV: SharedValue<number>;
  holdRef: React.MutableRefObject<{ v: number; t: number }>; playing: boolean; duration: number; loading: boolean; failed: boolean;
}) {
  const t = useT();
  const progress = useProgress();
  markRender('thanh thời gian');
  // đang kéo tua (cử chỉ tua nằm ở VinylPlayer): số giờ bên trái chỉ cập nhật khi đổi sang GIÂY khác (không vẽ lại mỗi khung)
  const durSV = useSharedValue(duration);
  useEffect(() => {
    durSV.value = duration;
  }, [duration]); // eslint-disable-line react-hooks/exhaustive-deps
  const [scrubSec, setScrubSec] = useState<number | null>(null);
  useAnimatedReaction(
    () => (scrubSV.value < 0 ? -1 : Math.floor(scrubSV.value * durSV.value)),
    (v, prev) => {
      if (v !== prev) scheduleOnRN(setScrubSec, v < 0 ? null : v);
    }
  );
  // Nút chạy theo giờ đang phát: trình phát báo giờ mỗi ~0,5s → trước đây nút nhảy cóc từng nấc. Giờ mỗi lần báo, nút chạy ĐỀU
  // (tuyến tính) tới chỗ sẽ tới sau 0,5s → liền mạch. Nhảy xa (đổi bài, tua bằng nút khác) thì trượt nhanh 250ms
  const h = holdRef.current;
  const holding = h.v >= 0 && Date.now() - h.t < 2500 && Math.abs(progress - h.v * duration) > 1.5;
  useEffect(() => {
    if (duration <= 0 || scrubSV.value >= 0) return;
    if (holdRef.current.v >= 0) {
      if (holding) return;
      holdRef.current.v = -1;
    }
    const now = Math.min(1, progress / duration);
    const jump = Math.abs(now - posSV.value) * duration > 2;
    if (jump || !playing) posSV.value = withTiming(now, { duration: jump ? 250 : 150, easing: Easing.bezier(0.23, 1, 0.32, 1) });
    else posSV.value = withTiming(Math.min(1, (progress + 0.5) / duration), { duration: 500, easing: Easing.linear });
  }, [progress, duration, playing]); // eslint-disable-line react-hooks/exhaustive-deps
  const curSec = scrubSec ?? (holding ? h.v * duration : progress);
  const cur = fmt(curSec);
  const right = loading ? t('common.loading') : failed ? t('np.failed') : fmt(duration);

  // ---- vẽ theo lp (vị trí nút: posSV, trên luồng giao diện)
  // Bản Skia (Canvas) đôi lúc mở player lên không vẽ ra (21/11: Tyson chọn đổi sang react-native-svg). SVG là view native
  // thường của iOS nên không phụ thuộc lớp Metal như Skia. Hình học giữ nguyên: cung tâm (cx, cy), bán kính r, chạy từ góc
  // đầu bài tới góc cuối bài; số giờ là chữ thường xoay theo tiếp tuyến tại hai đầu đường chữ (chữ ngắn, cung rất lớn → gần
  // như trùng chữ uốn cong của bản cũ)
  const { r, rt, cx0, cy0, cx1, cy1, a0, a1, b0, b1, ta0, ta1, tb0, tb1 } = g;
  const trackProps = useAnimatedProps(() => {
    const k = lp.value;
    return { d: svgArc(mix(cx0, cx1, k), mix(cy0, cy1, k), r, mix(a0, b0, k), mix(a1, b1, k)) };
  });
  const fillProps = useAnimatedProps(() => {
    const k = lp.value;
    const s0 = mix(a0, b0, k);
    return { d: svgArc(mix(cx0, cx1, k), mix(cy0, cy1, k), r, s0, mix(s0, mix(a1, b1, k), posSV.value)), stroke: accent.value };
  });
  const knobProps = useAnimatedProps(() => {
    const k = lp.value;
    const a = mix(mix(a0, b0, k), mix(a1, b1, k), posSV.value);
    return { cx: mix(cx0, cx1, k) + r * Math.cos(a), cy: mix(cy0, cy1, k) + r * Math.sin(a), r: scrubSV.value >= 0 ? 9 : 6.5 };
  });
  const leftLabel = useAnimatedStyle(() => labelAt(lp.value, cx0, cx1, cy0, cy1, rt, ta0, tb0));
  const rightLabel = useAnimatedStyle(() => labelAt(lp.value, cx0, cx1, cy0, cy1, rt, ta1, tb1));

  return (
    <>
      <Svg style={StyleSheet.absoluteFill} pointerEvents="none">
        <AnimatedSvgPath animatedProps={trackProps} stroke="rgba(255,255,255,0.18)" strokeWidth={3} strokeLinecap="round" fill="none" />
        <AnimatedSvgPath animatedProps={fillProps} strokeWidth={3} strokeLinecap="round" fill="none" />
        <AnimatedSvgCircle animatedProps={knobProps} fill="#FFFFFF" />
      </Svg>
      {/* số giờ: khung 0×0 đặt ở đầu đường chữ, xoay theo tiếp tuyến; chữ bám chân vào gốc khung (trái: bắt đầu tại gốc,
          phải: kết thúc tại gốc) */}
      <Animated.View pointerEvents="none" style={[styles.label, leftLabel]}>
        <Text numberOfLines={1} style={[styles.labelText, { left: 0 }]}>{cur}</Text>
      </Animated.View>
      <Animated.View pointerEvents="none" style={[styles.label, rightLabel]}>
        <Text numberOfLines={1} style={[styles.labelText, { right: 0, textAlign: 'right' }, failed && { color: '#FF8A80' }]}>{right}</Text>
      </Animated.View>
    </>
  );
});

const styles = StyleSheet.create({
  grabberWrap: { position: 'absolute', left: 0, right: 0, alignItems: 'center' },
  grabber: { width: 40, height: 5, borderRadius: 3, backgroundColor: 'rgba(255,255,255,0.45)' },
  icons: { position: 'absolute', gap: 8 },
  vol: { position: 'absolute', width: 40, height: 230, alignItems: 'center', gap: 6 },
  volSign: { color: TEXT2, fontWeight: '700', fontSize: 15 },
  info: { position: 'absolute', left: 64, right: 64, alignItems: 'center' },
  artist: { color: TEXT2, fontSize: 14, fontWeight: '600', letterSpacing: 0.3 },
  title: { color: TEXT, fontSize: 24, fontWeight: '800', letterSpacing: -0.3, marginTop: 2 },
  ctlWrap: { position: 'absolute', left: 0, right: 0, alignItems: 'center' },
  controls: {
    flexDirection: 'row', alignItems: 'center', gap: 6, padding: 6, borderRadius: 22, borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(255,255,255,0.12)',
  },
  pill: {
    height: PILL, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8, borderRadius: PILL / 2, borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(255,255,255,0.12)',
  },
  pillCell: { width: 52, height: PILL, alignItems: 'center', justifyContent: 'center' },
  pillSep: { width: StyleSheet.hairlineWidth * 2, height: 20, backgroundColor: 'rgba(255,255,255,0.28)' },
  label: { position: 'absolute', left: 0, top: 0, width: 0, height: 0 },
  labelText: { position: 'absolute', bottom: -3, width: 120, color: TEXT2, fontSize: 12, fontWeight: '600', fontFamily: Platform.select({ ios: 'Helvetica Neue', default: undefined }) },
  btn: { width: 62, height: 56, borderRadius: 16, borderCurve: 'continuous', alignItems: 'center', justifyContent: 'center' },
});
