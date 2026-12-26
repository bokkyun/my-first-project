import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  FIB_TARGET_FROM,
  FIB_TARGET_TO,
  formatPriceNumber,
  formatUsd,
  formatVolumeRatio,
  normalizeCurrency,
} from '../../utils/priceAction';
import { boxesOverlap, pickClearSpot, pickColumnRight, stackLabels } from '../../utils/chartLabels';
import { useLang } from '../../i18n/langContext';

/**
 * 캔들차트 + 프라이스 액션 오버레이 (Canvas)
 *
 * - 캔들/거래량, 가격·날짜 축, 크로스헤어·OHLCV 툴팁
 * - 자동 분석 오버레이: 추세 채널 · BOS · Entry Long · 피보나치 · 손절가
 * - 수동 드로잉: 추세 채널 · BOS 수평선 · 진입 박스 · 피보나치
 */

const COLORS = {
  bg: '#0b1220',
  grid: 'rgba(148, 163, 184, 0.13)',
  axis: 'rgba(148, 163, 184, 0.35)',
  text: '#94a3b8',
  textBright: '#e2e8f0',
  up: '#f04452',
  down: '#3b82f6',
  channel: '#3b82f6',
  channelMid: '#60a5fa',
  bos: '#f59e0b',
  entry: '#a855f7',
  entryFill: 'rgba(168, 85, 247, 0.16)',
  target: '#34d399',
  targetFill: 'rgba(52, 211, 153, 0.10)',
  bullFlagUpper: '#22d3ee',
  bullFlagLower: '#fb923c',
  bullFlagFill: 'rgba(34, 211, 238, 0.12)',
  // FVG(페어 밸류 갭): 불리시 핑크 · 베어리시 회색 점선 · 눌림목 구간 겹침 금색
  fvgBull: '#f472b6',
  fvgBullFill: 'rgba(244, 114, 182, 0.13)',
  fvgBear: '#94a3b8',
  fvgBearFill: 'rgba(148, 163, 184, 0.08)',
  fvgOverlap: '#fde047',
  fvgOverlapFill: 'rgba(253, 224, 71, 0.12)',
  fib: {
    0: '#94a3b8',
    0.786: '#22d3ee',
    1: '#e2e8f0',
    1.272: '#34d399',
    1.414: '#34d399',
  },
  stop: '#f87171',
  crosshair: 'rgba(226, 232, 240, 0.45)',
};

/** 3단계 익절 타점 색: 매수가 청록 · 손절가 빨강 · 1차 익절 초록 · 2차 익절 주황 · 3차 익절 보라 */
const TP_COLORS = {
  entry: '#0d9488',
  sl: '#dc2626',
  tp1: '#059669',
  tp2: '#ea580c',
  tp3: '#7e22ce',
  buy: '#16a34a',
  buyText: '#4ade80',
};

const RIGHT_MARGIN_BARS = 8;
const FONT_FAMILY = "-apple-system, BlinkMacSystemFont, 'Malgun Gothic', 'Apple SD Gothic Neo', Roboto, sans-serif";

function clamp(v, lo, hi) {
  return Math.min(hi, Math.max(lo, v));
}

function fmtPrice(v, currency = 'KRW') {
  if (!Number.isFinite(v)) return '-';
  if (normalizeCurrency(currency) === 'USD') return formatUsd(v);
  return formatPriceNumber(v, 'KRW');
}

function fmtVolume(v, lang = 'ko') {
  if (!Number.isFinite(v)) return '-';
  if (lang === 'en') {
    if (v >= 1000000000) return `${(v / 1000000000).toFixed(1)}B`;
    if (v >= 1000000) return `${(v / 1000000).toFixed(1)}M`;
    if (v >= 1000) return `${(v / 1000).toFixed(v >= 100000 ? 0 : 1)}K`;
    return Math.round(v).toLocaleString('en-US');
  }
  if (v >= 100000000) return `${(v / 100000000).toFixed(1)}억`;
  if (v >= 10000) return `${(v / 10000).toFixed(v >= 1000000 ? 0 : 1)}만`;
  return Math.round(v).toLocaleString('ko-KR');
}

function fmtRatioLabel(ratio) {
  return ratio === 0 || ratio === 1 ? String(ratio) : String(ratio);
}

function niceStep(range, targetTicks = 5) {
  if (!(range > 0)) return 1;
  const rough = range / targetTicks;
  const mag = 10 ** Math.floor(Math.log10(rough));
  const norm = rough / mag;
  let step;
  if (norm <= 1) step = 1;
  else if (norm <= 2) step = 2;
  else if (norm <= 2.5) step = 2.5;
  else if (norm <= 5) step = 5;
  else step = 10;
  return step * mag;
}

function fibPrice(low, high, ratio) {
  return low + ratio * (high - low);
}

/** 수동 채널: 두 기준점과 캔들 고저로 평행선 폭을 자동 계산 */
function channelGeometry(p1, p2, candles, count) {
  const di = p2.i - p1.i;
  if (Math.abs(di) < 0.35) return null;
  const slope = (p2.price - p1.price) / di;
  const baseAt = (i) => p1.price + slope * (i - p1.i);
  const from = clamp(Math.ceil(Math.min(p1.i, p2.i)), 0, count - 1);
  const to = clamp(Math.floor(Math.max(p1.i, p2.i)), 0, count - 1);
  let upperOffset = 0;
  let lowerOffset = 0;
  if (to > from) {
    for (let k = from; k <= to; k += 1) {
      const c = candles[k];
      upperOffset = Math.max(upperOffset, c.high - baseAt(k));
      lowerOffset = Math.min(lowerOffset, c.low - baseAt(k));
    }
  }
  const fallbackWidth = (() => {
    const k = clamp(to, 0, count - 1);
    const c = candles[k];
    return c ? Math.max(c.high - c.low, c.close * 0.02) : Math.max(p1.price * 0.03, 1);
  })();
  if (slope >= 0) {
    lowerOffset = Math.min(lowerOffset, 0);
    if (upperOffset - lowerOffset < fallbackWidth * 0.4) upperOffset = lowerOffset + fallbackWidth;
  } else {
    upperOffset = Math.max(upperOffset, 0);
    if (upperOffset - lowerOffset < fallbackWidth * 0.4) lowerOffset = upperOffset - fallbackWidth;
  }
  return {
    slope,
    baseAt,
    lowerAt: (i) => baseAt(i) + lowerOffset,
    midAt: (i) => baseAt(i) + (lowerOffset + upperOffset) / 2,
    upperAt: (i) => baseAt(i) + upperOffset,
    startIndex: Math.min(p1.i, p2.i),
  };
}

function CandleChart({
  candles,
  analysis,
  showAuto = true,
  showTp = true,
  tpPlan = null,
  signals = [],
  tool = 'select',
  drawings = [],
  onAddDrawing,
  height = 460,
  currency = 'KRW',
}) {
  const { lang, t } = useLang();
  const wrapRef = useRef(null);
  const canvasRef = useRef(null);
  const layoutRef = useRef(null);
  const draftRef = useRef([]);
  const dragRef = useRef(null);

  const [size, setSize] = useState({ w: 0, h: height });
  const [hover, setHover] = useState(null);
  const [draftPoints, setDraftPoints] = useState([]);

  const count = candles.length;
  const priceCurrency = normalizeCurrency(currency);
  const fp = (v) => fmtPrice(v, priceCurrency);

  // 컨테이너 크기 추적
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return undefined;
    const update = () => {
      const rect = el.getBoundingClientRect();
      const w = Math.max(200, Math.round(rect.width));
      const h = Math.max(240, Math.round(rect.height || height));
      setSize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    window.addEventListener('resize', update);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', update);
    };
  }, [height]);

  const setDraft = useCallback((points) => {
    draftRef.current = points;
    setDraftPoints(points);
  }, []);

  // 도구·종목(캔들)이 바뀌면 그리던 도형 초기화
  useEffect(() => {
    dragRef.current = null;
    setDraft([]);
  }, [tool, candles, setDraft]);

  // ── 가격 범위 계산 (캔들 + 오버레이) ──
  const priceRange = useMemo(() => {
    if (count === 0) return { min: 0, max: 1 };
    let min = Infinity;
    let max = -Infinity;
    const include = (v) => {
      if (!Number.isFinite(v)) return;
      if (v < min) min = v;
      if (v > max) max = v;
    };
    for (const c of candles) {
      include(c.low);
      include(c.high);
    }
    if (showAuto && analysis) {
      const { channel, bos, entry, fib, stop, bullFlag, fvgs } = analysis;
      if (Array.isArray(fvgs)) {
        for (const f of fvgs) {
          include(f.low);
          include(f.high);
        }
      }
      if (bullFlag) {
        for (const pt of bullFlag.upperLine || []) include(pt.price);
        for (const pt of bullFlag.lowerLine || []) include(pt.price);
        include(bullFlag.breakoutPrice);
      }
      if (channel) {
        for (const i of [channel.startIndex, count - 1 + RIGHT_MARGIN_BARS]) {
          include(channel.lowerAt(i));
          include(channel.upperAt(i));
        }
      }
      if (bos) include(bos.level);
      if (entry) {
        include(entry.low);
        include(entry.high);
      }
      if (fib) {
        include(fib.low);
        include(fib.target2);
      }
      if (Number.isFinite(stop)) include(stop);
      if (showTp && tpPlan) {
        for (const v of [tpPlan.entry, tpPlan.sl, tpPlan.tp1, tpPlan.tp2, tpPlan.tp3]) include(v);
      }
    }
    for (const d of drawings) {
      if (d.type === 'bos') include(d.price);
      else if (d.type === 'zone' || d.type === 'fib') {
        include(d.p1.price);
        include(d.p2.price);
        if (d.type === 'fib') {
          const low = Math.min(d.p1.price, d.p2.price);
          const high = Math.max(d.p1.price, d.p2.price);
          include(low + FIB_TARGET_TO * (high - low));
        }
      } else if (d.type === 'channel') {
        const g = channelGeometry(d.p1, d.p2, candles, count);
        if (g) {
          for (const i of [Math.max(0, Math.floor(g.startIndex)), count - 1]) {
            include(g.lowerAt(i));
            include(g.upperAt(i));
          }
        }
      }
    }
    if (!Number.isFinite(min) || !Number.isFinite(max) || min === max) {
      return { min: min === max ? min - 1 : 0, max: min === max ? max + 1 : 1 };
    }
    const pad = (max - min) * 0.07;
    return { min: min - pad, max: max + pad };
  }, [candles, analysis, showAuto, showTp, tpPlan, drawings, count]);

  // ── 그리기 ──
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || size.w <= 0 || size.h <= 0) return;
    const dpr = window.devicePixelRatio || 1;
    if (canvas.width !== Math.round(size.w * dpr) || canvas.height !== Math.round(size.h * dpr)) {
      canvas.width = Math.round(size.w * dpr);
      canvas.height = Math.round(size.h * dpr);
    }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const W = size.w;
    const H = size.h;

    // 100만원이 넘는 종목도 가격이 잘리지 않게 축 폭을 글자에 맞춘다
    ctx.font = `700 10px ${FONT_FAMILY}`;
    const axisW = Math.max(W < 420 ? 50 : 58, Math.ceil(ctx.measureText(fp(priceRange.max)).width) + 14);
    const plotLeft = 8;
    const plotRight = W - axisW;
    const plotTop = 28;
    const plotBottom = H - 20;
    const plotH = plotBottom - plotTop;
    const volH = Math.max(32, Math.round(plotH * 0.15));
    const priceTop = plotTop;
    const priceBottom = plotBottom - volH - 8;
    const volTop = priceBottom + 8;
    const priceH = Math.max(60, priceBottom - priceTop);

    const barW = (plotRight - plotLeft) / (count + RIGHT_MARGIN_BARS);
    const xAt = (i) => plotLeft + (i + 0.5) * barW;
    const indexAt = (x) => (x - plotLeft) / barW - 0.5;
    const yAt = (p) => priceTop + ((priceRange.max - p) / (priceRange.max - priceRange.min)) * priceH;
    const priceAt = (y) => priceRange.max - ((y - priceTop) / priceH) * (priceRange.max - priceRange.min);

    layoutRef.current = {
      W, H, plotLeft, plotRight, plotTop, plotBottom, priceTop, priceBottom, volTop,
      barW, xAt, indexAt, yAt, priceAt, count, min: priceRange.min, max: priceRange.max,
    };

    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = COLORS.bg;
    ctx.fillRect(0, 0, W, H);

    // ── 그리드/축 ──
    const step = niceStep(priceRange.max - priceRange.min, W < 420 ? 4 : 5);
    ctx.font = `10px ${FONT_FAMILY}`;
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 1;
    const firstTick = Math.ceil(priceRange.min / step) * step;
    const lastPriceY = count > 0 ? clamp(yAt(candles[count - 1].close), priceTop + 8, priceBottom - 8) : -100;
    for (let p = firstTick; p <= priceRange.max; p += step) {
      const y = Math.round(yAt(p)) + 0.5;
      if (y < priceTop + 2 || y > priceBottom - 2) continue;
      ctx.strokeStyle = COLORS.grid;
      ctx.beginPath();
      ctx.moveTo(plotLeft, y);
      ctx.lineTo(plotRight, y);
      ctx.stroke();
      if (Math.abs(y - lastPriceY) < 14) continue; // 현재가 배지와 겹치는 눈금 숫자는 생략
      ctx.fillStyle = COLORS.text;
      ctx.textAlign = 'left';
      ctx.fillText(fp(p), plotRight + 5, y);
    }
    // 세로 날짜 그리드
    const dateEvery = Math.max(1, Math.ceil(count / (W < 420 ? 4 : 6)));
    ctx.textAlign = 'center';
    for (let i = Math.max(0, count - 1 - ((count - 1) % dateEvery)); i >= 0; i -= dateEvery) {
      const x = Math.round(xAt(i)) + 0.5;
      if (x < plotLeft + 12 || x > plotRight - 12) continue;
      ctx.strokeStyle = COLORS.grid;
      ctx.beginPath();
      ctx.moveTo(x, priceTop);
      ctx.lineTo(x, plotBottom);
      ctx.stroke();
      const label = candles[i].date ? candles[i].date.slice(5).replace('-', '.') : '';
      ctx.fillStyle = COLORS.text;
      ctx.fillText(label, x, plotBottom + 11);
    }
    // 구분선 (가격/거래량)
    ctx.strokeStyle = COLORS.axis;
    ctx.beginPath();
    ctx.moveTo(plotLeft, priceBottom + 4.5);
    ctx.lineTo(plotRight, priceBottom + 4.5);
    ctx.moveTo(plotLeft + 0.5, plotTop);
    ctx.lineTo(plotLeft + 0.5, plotBottom);
    ctx.moveTo(plotRight + 0.5, plotTop);
    ctx.lineTo(plotRight + 0.5, plotBottom);
    ctx.stroke();
    ctx.fillStyle = COLORS.text;
    ctx.textAlign = 'left';
    ctx.fillText(t('거래량', 'Volume'), plotLeft + 4, volTop + 7);

    const pillBoxes = [];
    const drawPill = (x, y, text, bg, fg = '#fff', align = 'left', font = `700 10px ${FONT_FAMILY}`) => {
      ctx.font = font;
      const w = ctx.measureText(text).width + 12;
      const h = 16;
      let left = align === 'right' ? x - w : align === 'center' ? x - w / 2 : x;
      left = clamp(left, plotLeft + 2, plotRight - w - 2);
      const top = clamp(y - h / 2, plotTop + 1, plotBottom - h - 1);
      ctx.fillStyle = bg;
      ctx.beginPath();
      ctx.roundRect(left, top, w, h, 4);
      ctx.fill();
      ctx.fillStyle = fg;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, left + 6, top + h / 2 + 0.5);
      const box = { left, top, w, h };
      pillBoxes.push(box);
      return box;
    };

    const pillOverlaps = (left, top, w, h) => pillBoxes.some((b) => boxesOverlap({ left, top, w, h }, b, 3));

    // 가격선 이름표 묶음: 서로 겹치지 않게 쌓고, 봉을 덜 가리는 자리에 둔 뒤 원래 선과 이어 준다
    const drawLabelColumn = (items, anchorX) => {
      const font = `700 10px ${FONT_FAMILY}`;
      const h = 16;
      ctx.font = font;
      const visible = items
        .map((it) => ({ ...it, lineY: yAt(it.price), w: ctx.measureText(it.text).width + 12 }))
        .filter((it) => it.lineY >= priceTop && it.lineY <= priceBottom);
      const labels = stackLabels(visible, { top: priceTop + 2, bottom: priceBottom - 2, height: h, gap: 3 });
      if (labels.length === 0) return;
      const right = pickColumnRight(labels, {
        minLeft: plotLeft + 3,
        maxRight: plotRight - 14,
        anchorX,
        height: h,
        barHalf: Math.max(0.5, barW * 0.31),
        // 최근 봉일수록 가리지 않도록 비중을 높인다
        bars: candles.map((k, i) => ({ x: xAt(i), top: yAt(k.high), bottom: yAt(k.low), weight: i >= count - 15 ? 6 : 1 })),
        blocked: pillBoxes,
      });
      for (const it of labels) {
        const cy = it.top + h / 2;
        const toX = right < anchorX ? anchorX : Math.min(plotRight, right + 12);
        if (right < anchorX || Math.abs(cy - it.lineY) > 2) {
          ctx.save();
          ctx.strokeStyle = it.color;
          ctx.globalAlpha = 0.55;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(right, cy);
          ctx.lineTo(toX, it.lineY);
          ctx.stroke();
          ctx.restore();
        }
      }
      for (const it of labels) {
        drawPill(right, it.top + h / 2, it.text, it.bg || 'rgba(11, 18, 32, 0.86)', it.bg ? it.fg : it.color, 'right', font);
      }
    };

    // 기존 라벨(BOS·Entry Long·손절)과 겹치지 않는 자리를 찾아 배지를 그림
    const drawPillClear = (x, y, text, bg, fg = '#fff', align = 'left', font = `700 10px ${FONT_FAMILY}`) => {
      ctx.font = font;
      const w = ctx.measureText(text).width + 12;
      const h = 16;
      const baseLeft = clamp(align === 'right' ? x - w : align === 'center' ? x - w / 2 : x, plotLeft + 2, plotRight - w - 2);
      const baseTop = clamp(y - h / 2, plotTop + 1, plotBottom - h - 1);
      const step = h + 4;
      for (let attempt = 0; attempt < 12; attempt += 1) {
        const shift = attempt === 0 ? 0 : (attempt % 2 === 1 ? 1 : -1) * Math.ceil(attempt / 2) * step;
        const top = baseTop + shift;
        if (top < plotTop + 1 || top + h > plotBottom - 1) continue;
        if (!pillOverlaps(baseLeft, top, w, h)) {
          return drawPill(baseLeft + w, top + h / 2, text, bg, fg, 'right', font);
        }
      }
      for (let k = 1; k <= 6; k += 1) {
        const left = baseLeft - k * (w + 6);
        if (left < plotLeft + 2) break;
        if (!pillOverlaps(left, baseTop, w, h)) {
          return drawPill(left + w, baseTop + h / 2, text, bg, fg, 'right', font);
        }
      }
      return drawPill(x, y, text, bg, fg, align, font);
    };

    const drawHLine = (fromIndex, price, color, { dash = [], width = 1.2, toRight = true } = {}) => {
      const y = Math.round(yAt(price)) + 0.5;
      if (y < plotTop || y > priceBottom) return;
      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.setLineDash(dash);
      ctx.beginPath();
      ctx.moveTo(clamp(xAt(fromIndex), plotLeft, plotRight), y);
      ctx.lineTo(toRight ? plotRight : clamp(xAt(fromIndex), plotLeft, plotRight), y);
      ctx.stroke();
      ctx.restore();
    };

    const rightEdgeIndex = count - 1 + RIGHT_MARGIN_BARS;

    // ── 자동 분석: 아래 레이어 (채널·피보나치·진입박스·Bull Flag) ──
    const tpActive = Boolean(showTp && tpPlan && tpPlan.ordered);
    if (showAuto && analysis) {
      const { channel, fib, entry, bullFlag, fvgs } = analysis;
      // FVG 박스: 캔들·다른 구간 박스보다 아래 레이어에 반투명으로 깔고, 생성 봉부터 현재 봉(유효 구간)까지만 그린다
      if (Array.isArray(fvgs) && fvgs.length > 0) {
        for (const f of fvgs) {
          const yHi = yAt(f.high);
          const yLo = yAt(f.low);
          const top = Math.min(yHi, yLo);
          const h = Math.max(1, Math.abs(yLo - yHi));
          if (top > priceBottom || top + h < priceTop) continue;
          const xa = clamp(xAt(clamp(f.createdAtIndex, 0, count - 1)), plotLeft, plotRight);
          const xb = clamp(xAt(clamp(f.endIndex, 0, count - 1)), plotLeft, plotRight);
          const left = Math.min(xa, xb);
          const width = Math.max(2, Math.abs(xb - xa));
          const isOverlap = Boolean(f.overlapsEntry);
          const isBull = f.direction === 'bullish';
          ctx.save();
          ctx.fillStyle = isOverlap ? COLORS.fvgOverlapFill : isBull ? COLORS.fvgBullFill : COLORS.fvgBearFill;
          ctx.fillRect(left, top, width, h);
          ctx.strokeStyle = isOverlap ? COLORS.fvgOverlap : isBull ? COLORS.fvgBull : COLORS.fvgBear;
          ctx.globalAlpha = isOverlap ? 0.95 : isBull ? 0.8 : 0.65;
          ctx.lineWidth = 1;
          if (!isBull && !isOverlap) ctx.setLineDash([4, 3]);
          ctx.strokeRect(Math.round(left) + 0.5, Math.round(top) + 0.5, width, h);
          ctx.restore();
        }
      }
      if (channel) {
        const x1 = clamp(xAt(Math.max(0, channel.startIndex)), plotLeft, plotRight);
        const x2 = clamp(xAt(rightEdgeIndex), plotLeft, plotRight);
        const upA = channel.upperAt(channel.startIndex);
        const upB = channel.upperAt(rightEdgeIndex);
        const loA = channel.lowerAt(channel.startIndex);
        const loB = channel.lowerAt(rightEdgeIndex);
        ctx.save();
        ctx.fillStyle = 'rgba(59, 130, 246, 0.07)';
        ctx.beginPath();
        ctx.moveTo(x1, yAt(upA));
        ctx.lineTo(x2, yAt(upB));
        ctx.lineTo(x2, yAt(loB));
        ctx.lineTo(x1, yAt(loA));
        ctx.closePath();
        ctx.fill();
        ctx.restore();
        ctx.save();
        ctx.strokeStyle = COLORS.channel;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(x1, yAt(upA));
        ctx.lineTo(x2, yAt(upB));
        ctx.moveTo(x1, yAt(loA));
        ctx.lineTo(x2, yAt(loB));
        ctx.stroke();
        ctx.strokeStyle = COLORS.channelMid;
        ctx.lineWidth = 1;
        ctx.setLineDash([5, 4]);
        ctx.beginPath();
        ctx.moveTo(x1, yAt(channel.midAt(channel.startIndex)));
        ctx.lineTo(x2, yAt(channel.midAt(rightEdgeIndex)));
        ctx.stroke();
        ctx.restore();
      }
      if (fib) {
        const x1 = clamp(xAt(Math.max(0, fib.startIndex)), plotLeft, plotRight);
        const x2 = clamp(xAt(rightEdgeIndex), plotLeft, plotRight);
        // 목표 구간 박스 (1.272 ~ 1.414)
        const ty1 = yAt(fib.target1);
        const ty2 = yAt(fib.target2);
        ctx.save();
        ctx.fillStyle = COLORS.targetFill;
        ctx.fillRect(x1, Math.min(ty1, ty2), x2 - x1, Math.abs(ty2 - ty1));
        ctx.strokeStyle = 'rgba(52, 211, 153, 0.55)';
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 3]);
        ctx.strokeRect(Math.round(x1) + 0.5, Math.round(Math.min(ty1, ty2)) + 0.5, x2 - x1, Math.max(1, Math.abs(ty2 - ty1)));
        ctx.restore();
        for (const level of fib.levels) {
          // 익절 모드에서는 1.272·1.414 목표선을 1차·2차 익절 색상선으로 대신 그린다
          if (tpActive && (level.ratio === FIB_TARGET_FROM || level.ratio === FIB_TARGET_TO)) continue;
          const y = yAt(level.price);
          const color = COLORS.fib[level.ratio] || COLORS.text;
          ctx.save();
          ctx.strokeStyle = color;
          ctx.globalAlpha = level.ratio === 0 ? 0.6 : 0.85;
          ctx.lineWidth = 1;
          ctx.setLineDash(level.ratio === 0 || level.ratio === 1 ? [5, 4] : []);
          ctx.beginPath();
          ctx.moveTo(x1, y);
          ctx.lineTo(x2, y);
          ctx.stroke();
          ctx.restore();
        }
      }
      // 1차 · 2차 · 3차 익절 수평 타점선 (초록·주황·보라)
      if (tpActive) {
        const startIdx = fib ? fib.startIndex : (entry ? entry.startIndex : count - 1);
        const x1 = clamp(xAt(Math.max(0, startIdx)), plotLeft, plotRight);
        const x2 = clamp(xAt(rightEdgeIndex), plotLeft, plotRight);
        for (const [price, color] of [
          [tpPlan.tp1, TP_COLORS.tp1],
          [tpPlan.tp2, TP_COLORS.tp2],
          [tpPlan.tp3, TP_COLORS.tp3],
        ]) {
          if (!Number.isFinite(price)) continue;
          const y = Math.round(yAt(price)) + 0.5;
          if (y < plotTop || y > priceBottom) continue;
          ctx.save();
          ctx.strokeStyle = color;
          ctx.globalAlpha = 0.8;
          ctx.lineWidth = 1.3;
          ctx.beginPath();
          ctx.moveTo(x1, y);
          ctx.lineTo(x2, y);
          ctx.stroke();
          ctx.restore();
        }
      }
      if (entry) {
        const x1 = clamp(xAt(Math.max(0, entry.startIndex)), plotLeft, plotRight);
        const x2 = clamp(xAt(rightEdgeIndex), plotLeft, plotRight);
        const y1 = yAt(entry.high);
        const y2 = yAt(entry.low);
        ctx.save();
        ctx.fillStyle = COLORS.entryFill;
        ctx.fillRect(x1, Math.min(y1, y2), x2 - x1, Math.abs(y2 - y1));
        ctx.strokeStyle = COLORS.entry;
        ctx.lineWidth = 1.2;
        ctx.strokeRect(Math.round(x1) + 0.5, Math.round(Math.min(y1, y2)) + 0.5, x2 - x1, Math.max(1, Math.abs(y2 - y1)));
        ctx.restore();
      }
      if (bullFlag?.upperLine?.length === 2 && bullFlag?.lowerLine?.length === 2) {
        const [u0, u1] = bullFlag.upperLine;
        const [l0, l1] = bullFlag.lowerLine;
        const x0 = clamp(xAt(u0.idx), plotLeft, plotRight);
        const x1 = clamp(xAt(u1.idx), plotLeft, plotRight);
        const xRight = clamp(xAt(rightEdgeIndex), plotLeft, plotRight);
        ctx.save();
        // 수렴 구간 음영
        ctx.fillStyle = COLORS.bullFlagFill;
        ctx.beginPath();
        ctx.moveTo(x0, yAt(u0.price));
        ctx.lineTo(x1, yAt(u1.price));
        ctx.lineTo(x1, yAt(l1.price));
        ctx.lineTo(x0, yAt(l0.price));
        ctx.closePath();
        ctx.fill();
        // 상단 저항선(시안) · 하단 지지선(주황)
        ctx.lineWidth = 1.8;
        ctx.strokeStyle = COLORS.bullFlagUpper;
        ctx.beginPath();
        ctx.moveTo(x0, yAt(u0.price));
        ctx.lineTo(x1, yAt(u1.price));
        ctx.stroke();
        ctx.strokeStyle = COLORS.bullFlagLower;
        ctx.beginPath();
        ctx.moveTo(x0, yAt(l0.price));
        ctx.lineTo(x1, yAt(l1.price));
        ctx.stroke();
        // 돌파 기준선을 오른쪽으로 연장(점선)
        ctx.strokeStyle = 'rgba(34, 211, 238, 0.55)';
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo(x1, yAt(u1.price));
        ctx.lineTo(xRight, yAt(u1.price));
        ctx.stroke();
        ctx.restore();
      }
    }

    // ── 수동 드로잉 (아래 레이어) ──
    const drawManualUnder = (d, preview = false) => {
      if (!d) return;
      ctx.save();
      ctx.globalAlpha = preview ? 0.7 : 1;
      if (d.type === 'channel') {
        const g = channelGeometry(d.p1, d.p2, candles, count);
        if (g) {
          const x1 = clamp(xAt(Math.max(0, g.startIndex)), plotLeft, plotRight);
          const x2 = clamp(xAt(rightEdgeIndex), plotLeft, plotRight);
          const sIdx = Math.max(0, g.startIndex);
          ctx.fillStyle = 'rgba(56, 189, 248, 0.08)';
          ctx.beginPath();
          ctx.moveTo(x1, yAt(g.upperAt(sIdx)));
          ctx.lineTo(x2, yAt(g.upperAt(rightEdgeIndex)));
          ctx.lineTo(x2, yAt(g.lowerAt(rightEdgeIndex)));
          ctx.lineTo(x1, yAt(g.lowerAt(sIdx)));
          ctx.closePath();
          ctx.fill();
          ctx.strokeStyle = '#38bdf8';
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.moveTo(x1, yAt(g.upperAt(sIdx)));
          ctx.lineTo(x2, yAt(g.upperAt(rightEdgeIndex)));
          ctx.moveTo(x1, yAt(g.lowerAt(sIdx)));
          ctx.lineTo(x2, yAt(g.lowerAt(rightEdgeIndex)));
          ctx.stroke();
          ctx.strokeStyle = 'rgba(125, 211, 252, 0.85)';
          ctx.lineWidth = 1;
          ctx.setLineDash([4, 4]);
          ctx.beginPath();
          ctx.moveTo(x1, yAt(g.midAt(sIdx)));
          ctx.lineTo(x2, yAt(g.midAt(rightEdgeIndex)));
          ctx.stroke();
        }
      } else if (d.type === 'zone') {
        const xa = xAt(d.p1.i);
        const xb = xAt(d.p2.i);
        const ya = yAt(d.p1.price);
        const yb = yAt(d.p2.price);
        const left = Math.min(xa, xb);
        const width = Math.max(4, Math.abs(xb - xa));
        const top = Math.min(ya, yb);
        const h = Math.max(2, Math.abs(yb - ya));
        ctx.fillStyle = COLORS.entryFill;
        ctx.fillRect(left, top, width, h);
        ctx.strokeStyle = COLORS.entry;
        ctx.lineWidth = 1.2;
        ctx.strokeRect(Math.round(left) + 0.5, Math.round(top) + 0.5, width, h);
      } else if (d.type === 'fib') {
        const low = Math.min(d.p1.price, d.p2.price);
        const high = Math.max(d.p1.price, d.p2.price);
        if (high > low) {
          const x1 = clamp(xAt(Math.min(d.p1.i, d.p2.i)), plotLeft, plotRight);
          const x2 = clamp(xAt(rightEdgeIndex), plotLeft, plotRight);
          const ty1 = yAt(fibPrice(low, high, FIB_TARGET_FROM));
          const ty2 = yAt(fibPrice(low, high, FIB_TARGET_TO));
          ctx.fillStyle = COLORS.targetFill;
          ctx.fillRect(x1, Math.min(ty1, ty2), x2 - x1, Math.abs(ty2 - ty1));
          for (const ratio of [0, 0.786, 1, 1.272, 1.414]) {
            const p = fibPrice(low, high, ratio);
            const y = yAt(p);
            ctx.strokeStyle = COLORS.fib[ratio];
            ctx.lineWidth = ratio >= 1.272 ? 1.4 : 1;
            ctx.setLineDash(ratio === 0 || ratio === 1 ? [5, 4] : []);
            ctx.beginPath();
            ctx.moveTo(x1, y);
            ctx.lineTo(x2, y);
            ctx.stroke();
          }
        }
      } else if (d.type === 'bos') {
        const y = Math.round(yAt(d.price)) + 0.5;
        ctx.strokeStyle = COLORS.bos;
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(clamp(xAt(d.i), plotLeft, plotRight), y);
        ctx.lineTo(plotRight, y);
        ctx.stroke();
      }
      ctx.restore();
    };

    for (const d of drawings) drawManualUnder(d);

    // 초안(그리는 중) 미리보기 - 아래 레이어
    if (draftPoints.length >= 1 && hover) {
      const p1 = draftPoints[0];
      const p2 = draftPoints[1] || { i: hover.i, price: hover.price };
      if (tool === 'zone' && draftPoints.length >= 1) {
        drawManualUnder({ type: 'zone', p1, p2 }, true);
      } else if (tool === 'channel' && draftPoints.length === 1) {
        drawManualUnder({ type: 'channel', p1, p2 }, true);
      } else if (tool === 'fib' && draftPoints.length === 1) {
        drawManualUnder({ type: 'fib', p1, p2 }, true);
      }
    }

    // ── 캔들 + 거래량 ──
    let maxVol = 0;
    for (const c of candles) if (c.volume > maxVol) maxVol = c.volume;
    const bodyW = Math.max(1, barW * 0.62);
    const hoverIdx = hover?.inside ? Math.round(hover.i) : -1;
    if (hoverIdx >= 0 && hoverIdx < count) {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.05)';
      ctx.fillRect(xAt(hoverIdx) - barW / 2, priceTop, barW, plotBottom - priceTop);
    }
    for (let i = 0; i < count; i += 1) {
      const c = candles[i];
      const x = xAt(i);
      const up = c.close >= c.open;
      const color = up ? COLORS.up : COLORS.down;
      ctx.strokeStyle = color;
      ctx.lineWidth = Math.min(1.6, Math.max(1, barW * 0.12));
      ctx.beginPath();
      ctx.moveTo(x, yAt(c.high));
      ctx.lineTo(x, yAt(c.low));
      ctx.stroke();
      const yO = yAt(c.open);
      const yC = yAt(c.close);
      const top = Math.min(yO, yC);
      const h = Math.max(1, Math.abs(yC - yO));
      ctx.fillStyle = color;
      ctx.fillRect(x - bodyW / 2, top, bodyW, h);
      if (maxVol > 0) {
        const vh = (c.volume / maxVol) * (plotBottom - volTop);
        ctx.fillStyle = up ? 'rgba(240, 68, 82, 0.45)' : 'rgba(59, 130, 246, 0.45)';
        ctx.fillRect(x - bodyW / 2, plotBottom - vh, bodyW, Math.max(1, vh));
      }
    }

    // ── 자동 분석: 위 레이어 (라벨·BOS·손절·Bull Flag) ──
    if (showAuto && analysis) {
      const { channel, bos, entry, fib, stop, bullFlag } = analysis;
      const tpOn = tpActive;
      const labelItems = [];
      if (fib) {
        // 좁은 화면에서는 목표가만 표시한다 (나머지 가격은 아래 요약에 있음)
        for (const level of fib.levels) {
          // 익절 모드에서는 1.272·1.414 라벨을 1차·2차 익절 배지로 대신 보여준다
          if (tpOn && (level.ratio === FIB_TARGET_FROM || level.ratio === FIB_TARGET_TO)) continue;
          if (W < 420 && !level.isTarget && !tpOn) continue; // TP 모드에서는 좁은 화면에서도 기준선(0·0.786·1) 이름표를 숨긴다
          if (W < 420 && tpOn) continue; // 좁은 화면 익절 모드: 가격 이름표는 매수가·손절가·1~3차 익절만
          const name = level.ratio === FIB_TARGET_FROM
            ? t('1차 익절 목표 ', 'TP1 ')
            : level.ratio === FIB_TARGET_TO
              ? t('2차 익절 목표 ', 'TP2 ')
              : `${fmtRatioLabel(level.ratio)} · `;
          labelItems.push({
            price: level.price,
            text: `${name}${fp(level.price)}`,
            color: COLORS.fib[level.ratio] || COLORS.text,
            priority: level.isTarget ? 3 : 1,
          });
        }
      }
      if (bos) {
        const y = Math.round(yAt(bos.level)) + 0.5;
        if (y >= plotTop && y <= priceBottom) {
          ctx.save();
          ctx.strokeStyle = COLORS.bos;
          ctx.lineWidth = 1.5;
          ctx.setLineDash(bos.broken ? [] : [6, 4]);
          ctx.beginPath();
          ctx.moveTo(clamp(xAt(bos.pivotIndex), plotLeft, plotRight), y);
          ctx.lineTo(plotRight, y);
          ctx.stroke();
          ctx.restore();
          if (bos.broken && bos.breakIndex != null) {
            const bx = clamp(xAt(bos.breakIndex), plotLeft, plotRight);
            ctx.fillStyle = COLORS.bos;
            ctx.beginPath();
            ctx.arc(bx, y, 3, 0, Math.PI * 2);
            ctx.fill();
          }
          // 돌파 완료 시 거래량 배수도 짧게 붙인다 (좁은 화면은 공간이 없어 생략 — 요약 패널에 표시)
          const volCheck = bos.broken ? (analysis.volumeCheck || null) : null;
          const volSuffix = volCheck && Number.isFinite(volCheck.ratio) && W >= 420
            ? (lang === 'en'
              ? ` · Vol ${formatVolumeRatio(volCheck.ratio)}x ${volCheck.ok ? '✓' : '⚠️'}`
              : ` · 거래량 ${formatVolumeRatio(volCheck.ratio)}배 ${volCheck.ok ? '✓' : '⚠️'}`)
            : '';
          labelItems.push({
            price: bos.level,
            text: `${bos.broken ? t('돌파 완료', 'Breakout Confirmed') : t('돌파 시 매입검토', 'Buy on Breakout')} ${fp(bos.level)}${volSuffix}`,
            color: COLORS.bos,
            bg: COLORS.bos,
            fg: '#1f2937',
            priority: 4,
          });
        }
      }
      if (tpOn) {
        // ── 3단계 익절 타점: 매수가(청록) · 손절가(빨강) · 1차 익절(초록) · 2차 익절(주황) · 3차 익절(보라) ──
        const lineFrom = entry ? Math.max(0, entry.startIndex) : count - 1;
        if (Number.isFinite(tpPlan.entry)) {
          drawHLine(lineFrom, tpPlan.entry, TP_COLORS.entry, { dash: [3, 3], width: 1.2 });
          labelItems.push({
            price: tpPlan.entry,
            text: `${t('매수가', 'Entry')} ${fp(tpPlan.entry)}`,
            color: TP_COLORS.entry,
            bg: TP_COLORS.entry,
            fg: '#fff',
            priority: 5,
          });
        }
        if (Number.isFinite(tpPlan.sl)) {
          drawHLine(lineFrom, tpPlan.sl, TP_COLORS.sl, { dash: [4, 4], width: 1.2 });
          labelItems.push({
            price: tpPlan.sl,
            text: `${t('손절가', 'Stop Loss')} ${fp(tpPlan.sl)}`,
            color: TP_COLORS.sl,
            bg: TP_COLORS.sl,
            fg: '#fff',
            priority: 5,
          });
        }
        for (const [price, label, color] of [
          [tpPlan.tp1, t('1차 익절', 'TP1'), TP_COLORS.tp1],
          [tpPlan.tp2, t('2차 익절', 'TP2'), TP_COLORS.tp2],
          [tpPlan.tp3, t('3차 익절', 'TP3'), TP_COLORS.tp3],
        ]) {
          if (!Number.isFinite(price)) continue;
          labelItems.push({
            price,
            text: `${label} ${fp(price)}`,
            color,
            bg: color,
            fg: '#fff',
            priority: 3,
          });
        }
      } else {
        if (entry) {
          labelItems.push({
            price: (entry.low + entry.high) / 2,
            text: entry.label,
            color: COLORS.entry,
            bg: COLORS.entry,
            fg: '#fff',
            priority: 5,
          });
        }
        if (Number.isFinite(stop) && stop > priceRange.min && stop < priceRange.max) {
          drawHLine(entry ? Math.max(0, entry.startIndex) : count - 1, stop, COLORS.stop, { dash: [4, 4], width: 1.2 });
          labelItems.push({
            price: stop,
            text: `${t('손절가', 'Stop Loss')} ${fp(stop)}`,
            color: COLORS.stop,
            bg: COLORS.stop,
            fg: '#450a0a',
            priority: 5,
          });
        }
      }
      const anchorIndex = Math.min(fib ? fib.startIndex : count - 1, entry ? entry.startIndex : count - 1);
      drawLabelColumn(labelItems, clamp(xAt(Math.max(0, anchorIndex)), plotLeft, plotRight));
      if (channel) {
        // 내려가는 채널은 상단선 위, 올라가는 채널은 하단선 아래가 비어 있다
        const chStart = Math.max(0, Math.ceil(channel.startIndex));
        const falling = channel.slope <= 0;
        const chY = falling ? yAt(channel.upperAt(chStart)) - 9 : yAt(channel.lowerAt(chStart)) + 10;
        drawPillClear(
          xAt(chStart),
          clamp(chY, priceTop + 9, priceBottom - 9),
          t('추세 채널', 'Trend Channel'),
          'rgba(11, 18, 32, 0.78)',
          'rgba(96, 165, 250, 0.95)',
        );
      }
      if (bullFlag?.upperLine?.length === 2) {
        const isBreakout = bullFlag.status === 'breakout';
        // 패턴 선·캔들을 가리지 않도록 플롯 오른쪽 위 모서리에 배지를 둡니다(기존 라벨과 겹치면 drawPillClear가 비켜 놓음).
        drawPillClear(
          plotRight - 4,
          plotTop + 13,
          isBreakout ? t('🚩 상승 깃발 돌파', '🚩 Bull Flag Breakout') : t('🚩 상승 깃발 수렴', '🚩 Bull Flag Forming'),
          isBreakout ? '#0891b2' : 'rgba(14, 116, 144, 0.94)',
          '#fff',
          'right',
        );
      }

      // ── 과거 시그널 매수 화살표 + 도달 배지(1차익절·2차익절·3차익절·손절) ──
      if (showTp && signals.length > 0) {
        const visibleSignals = signals.filter((s) => s.index >= 0 && s.index < count);
        let lastBuyTextX = -Infinity;
        for (const s of visibleSignals) {
          const c = candles[s.index];
          if (!c) continue;
          const x = xAt(s.index);
          let above = false;
          let y = yAt(c.low) + 14;
          if (y > priceBottom - 10) {
            y = yAt(c.high) - 14;
            above = true;
          }
          y = clamp(y, plotTop + 9, priceBottom - 9);
          ctx.save();
          ctx.fillStyle = TP_COLORS.buy;
          ctx.beginPath();
          if (above) {
            ctx.moveTo(x, y + 5);
            ctx.lineTo(x - 4.5, y - 3);
            ctx.lineTo(x + 4.5, y - 3);
          } else {
            ctx.moveTo(x, y - 5);
            ctx.lineTo(x - 4.5, y + 3);
            ctx.lineTo(x + 4.5, y + 3);
          }
          ctx.closePath();
          ctx.fill();
          ctx.restore();
          // 캔들이 빽빽한 좁은 화면에서는 글자가 겹치지 않게 일정 간격마다만 매수 텍스트를 붙인다
          if (x - lastBuyTextX >= 30) {
            ctx.save();
            ctx.font = `800 9px ${FONT_FAMILY}`;
            ctx.fillStyle = TP_COLORS.buyText;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(t('매수', 'Buy'), x, clamp(above ? y - 10 : y + 11, plotTop + 6, priceBottom - 6));
            ctx.restore();
            lastBuyTextX = x;
          }
        }
        const hits = [];
        for (const s of visibleSignals) {
          for (const [key, label, color] of [
            ['tp1Index', t('1차익절', 'TP1'), TP_COLORS.tp1],
            ['tp2Index', t('2차익절', 'TP2'), TP_COLORS.tp2],
            ['tp3Index', t('3차익절', 'TP3'), TP_COLORS.tp3],
            ['slIndex', t('손절', 'SL'), TP_COLORS.sl],
          ]) {
            const hi = s[key];
            if (hi != null && hi >= 0 && hi < count) hits.push({ idx: hi, label, color });
          }
        }
        hits.sort((a, b) => a.idx - b.idx);
        for (const hit of hits) {
          const c = candles[hit.idx];
          if (!c) continue;
          let y = yAt(c.high) - 11;
          if (y < plotTop + 11) y = yAt(c.low) + 11;
          // 기존 이름표(BOS·ENTRY·SL·TP 등)와 겹치지 않는 자리에 그린다
          drawPillClear(xAt(hit.idx), clamp(y, plotTop + 9, priceBottom - 9), hit.label, hit.color, '#fff', 'center', `800 9px ${FONT_FAMILY}`);
        }
      }
    }

    // ── FVG 라벨: 봉과 기존 이름표를 가리지 않는 빈자리에 두고, 가는 선으로 구간 박스와 잇는다 ──
    if (showAuto && analysis && Array.isArray(analysis.fvgs)) {
      const fvgFont = `700 9.5px ${FONT_FAMILY}`;
      const fvgBars = candles.map((k, i) => ({ x: xAt(i), top: yAt(k.high), bottom: yAt(k.low), weight: i >= count - 20 ? 60 : 25 }));
      for (const f of analysis.fvgs) {
        const xa = clamp(xAt(clamp(f.createdAtIndex, 0, count - 1)), plotLeft, plotRight);
        const xb = clamp(xAt(clamp(f.endIndex, 0, count - 1)), plotLeft, plotRight);
        const yHi = yAt(f.high);
        const yLo = yAt(f.low);
        const topY = Math.min(yHi, yLo);
        const bottomY = Math.max(yHi, yLo);
        if (bottomY < priceTop - 4 || topY > priceBottom + 4) continue;
        const isOverlap = Boolean(f.overlapsEntry);
        const isBull = f.direction === 'bullish';
        // 겹침 구간은 금색으로 구분하므로 글자는 가격만 짧게 적는다 (뜻은 범례·요약에 있음)
        const text = `FVG${isBull ? '' : '↓'} ${fp(f.low)}~${fp(f.high)}`;
        const color = isOverlap ? COLORS.fvgOverlap : isBull ? COLORS.fvgBull : COLORS.fvgBear;
        const anchorX = (xa + xb) / 2;
        const anchorY = clamp((topY + bottomY) / 2, priceTop, priceBottom);
        ctx.font = fvgFont;
        const w = ctx.measureText(text).width + 12;
        const h = 16;
        const spot = pickClearSpot({
          w,
          h,
          anchorX,
          anchorY,
          bounds: { left: plotLeft + 3, right: plotRight - 3, top: priceTop + 2, bottom: priceBottom - 2 },
          barHalf: Math.max(0.5, barW * 0.31),
          bars: fvgBars,
          blocked: pillBoxes,
        });
        const lineX = clamp(anchorX, spot.left + 4, spot.left + w - 4);
        const lineY = spot.top > bottomY ? spot.top : spot.top + h < topY ? spot.top + h : null;
        ctx.save();
        ctx.strokeStyle = color;
        ctx.lineWidth = 1;
        if (lineY != null) {
          ctx.globalAlpha = 0.45;
          ctx.beginPath();
          ctx.moveTo(lineX, lineY);
          ctx.lineTo(anchorX, spot.top > bottomY ? bottomY : topY);
          ctx.stroke();
        }
        ctx.restore();
        const box = drawPill(spot.left, spot.top + h / 2, text, 'rgba(11, 18, 32, 0.8)', color, 'left', fvgFont);
        ctx.save();
        ctx.strokeStyle = color;
        ctx.globalAlpha = 0.6;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(box.left + 0.5, box.top + 0.5, box.w - 1, box.h - 1, 4);
        ctx.stroke();
        ctx.restore();
      }
    }

    // ── 수동 드로잉 라벨 ──
    for (const d of drawings) {
      if (d.type === 'bos') {
        drawPillClear(plotRight - 4, yAt(d.price) - 12, t('매입 돌파 기준선', 'Breakout Line'), COLORS.bos, '#1f2937', 'right');
      } else if (d.type === 'zone') {
        const left = Math.min(xAt(d.p1.i), xAt(d.p2.i));
        const top = Math.min(yAt(d.p1.price), yAt(d.p2.price));
        const bottom = Math.max(yAt(d.p1.price), yAt(d.p2.price));
        const py = top - 10 > plotTop + 8 ? top - 10 : Math.min(bottom + 10, priceBottom - 8);
        drawPillClear(clamp(left, plotLeft, plotRight) + 3, py, t('매수 추천 구간', 'Pullback Buy Zone'), COLORS.entry, '#fff', 'left');
      } else if (d.type === 'fib') {
        const low = Math.min(d.p1.price, d.p2.price);
        const high = Math.max(d.p1.price, d.p2.price);
        if (high > low) {
          const x1 = clamp(xAt(Math.min(d.p1.i, d.p2.i)), plotLeft, plotRight);
          drawLabelColumn([0, 0.786, 1, FIB_TARGET_FROM, FIB_TARGET_TO].map((ratio) => ({
            price: fibPrice(low, high, ratio),
            text: `${ratio} · ${fp(fibPrice(low, high, ratio))}`,
            color: COLORS.fib[ratio],
            priority: ratio >= FIB_TARGET_FROM ? 2 : 1,
          })), x1);
        }
      }
    }

    // 초안 미리보기 라벨
    if (draftPoints.length === 1 && hover && (tool === 'fib' || tool === 'bos')) {
      if (tool === 'fib') {
        const low = Math.min(draftPoints[0].price, hover.price);
        const high = Math.max(draftPoints[0].price, hover.price);
        if (high > low) {
          drawPill(plotLeft + 4, plotTop + 12, `${t('피보나치', 'Fibonacci')} 0 ~ 1.414 (${fp(low)} → ${fp(high)})`, 'rgba(15, 23, 42, 0.9)', '#e2e8f0', 'left', `700 10px ${FONT_FAMILY}`);
        }
      }
    }

    // ── 현재가 라인 + 축 배지 ──
    if (count > 0) {
      const last = candles[count - 1];
      const prev = count > 1 ? candles[count - 2] : null;
      const up = prev ? last.close >= prev.close : last.close >= last.open;
      const lineColor = up ? COLORS.up : COLORS.down;
      const y = Math.round(yAt(last.close)) + 0.5;
      if (y >= priceTop && y <= priceBottom) {
        ctx.save();
        ctx.strokeStyle = lineColor;
        ctx.globalAlpha = 0.75;
        ctx.lineWidth = 1;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(plotLeft, y);
        ctx.lineTo(plotRight, y);
        ctx.stroke();
        ctx.restore();
      }
      const badgeY = clamp(yAt(last.close), priceTop + 8, priceBottom - 8);
      ctx.font = `700 10px ${FONT_FAMILY}`;
      const label = fp(last.close);
      const w = Math.max(axisW - 4, ctx.measureText(label).width + 8);
      ctx.fillStyle = lineColor;
      ctx.beginPath();
      ctx.roundRect(plotRight + 2, badgeY - 8, w, 16, 4);
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, plotRight + 6, badgeY + 0.5);
    }

    // ── 크로스헤어 + 상단 OHLCV ──
    const focusIndex = hover?.inside ? clamp(Math.round(hover.i), 0, count - 1) : count - 1;
    const focus = count > 0 ? candles[focusIndex] : null;
    const focusPrev = focusIndex > 0 ? candles[focusIndex - 1] : null;
    const focusChange = focus && focusPrev && focusPrev.close > 0
      ? ((focus.close - focusPrev.close) / focusPrev.close) * 100
      : (focus ? ((focus.close - focus.open) / focus.open) * 100 : 0);
    if (focus) {
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.font = `700 10.5px ${FONT_FAMILY}`;
      const dateStr = focus.date ? focus.date.slice(2).replace(/-/g, '.') : '';
      let x = plotLeft + 2;
      ctx.fillStyle = '#cbd5e1';
      ctx.fillText(dateStr, x, 14);
      x += ctx.measureText(dateStr).width + 8;
      ctx.font = `10.5px ${FONT_FAMILY}`;
      const items = [
        [t('시', 'O'), focus.open, null],
        [t('고', 'H'), focus.high, null],
        [t('저', 'L'), focus.low, null],
        [t('종', 'C'), focus.close, focusChange >= 0 ? COLORS.up : COLORS.down],
      ];
      for (const [k, v, color] of items) {
        const txt = `${k} ${fp(v)}`;
        ctx.fillStyle = color || '#cbd5e1';
        if (x + ctx.measureText(txt).width > plotRight - 2) break;
        ctx.fillText(txt, x, 14);
        x += ctx.measureText(txt).width + 7;
      }
      const pctText = `${focusChange >= 0 ? '+' : ''}${focusChange.toFixed(2)}%`;
      if (x + ctx.measureText(pctText).width < plotRight - 2) {
        ctx.fillStyle = focusChange >= 0 ? COLORS.up : COLORS.down;
        ctx.fillText(pctText, x, 14);
        x += ctx.measureText(pctText).width + 8;
      }
      const volText = `${t('량', 'Vol')} ${fmtVolume(focus.volume, lang)}`;
      if (W >= 480 && x + ctx.measureText(volText).width < plotRight - 2) {
        ctx.fillStyle = COLORS.text;
        ctx.fillText(volText, x, 14);
      }
    }

    if (hover?.inside && count > 0) {
      const idx = clamp(Math.round(hover.i), 0, count - 1);
      const cx = Math.round(xAt(idx)) + 0.5;
      ctx.save();
      ctx.strokeStyle = COLORS.crosshair;
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(cx, priceTop);
      ctx.lineTo(cx, plotBottom);
      ctx.stroke();
      const hy = clamp(hover.y, priceTop, priceBottom);
      ctx.beginPath();
      ctx.moveTo(plotLeft, Math.round(hy) + 0.5);
      ctx.lineTo(plotRight, Math.round(hy) + 0.5);
      ctx.stroke();
      ctx.restore();
      // 가격 배지
      const priceLabel = fp(clamp(hover.price, priceRange.min, priceRange.max));
      ctx.font = `700 10px ${FONT_FAMILY}`;
      const bw = Math.max(axisW - 4, ctx.measureText(priceLabel).width + 8);
      ctx.fillStyle = '#334155';
      ctx.beginPath();
      ctx.roundRect(plotRight + 2, hy - 8, bw, 16, 4);
      ctx.fill();
      ctx.fillStyle = '#f8fafc';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(priceLabel, plotRight + 6, hy + 0.5);
      // 날짜 배지
      const dLabel = candles[idx].date ? candles[idx].date.slice(5).replace('-', '.') : '';
      ctx.font = `700 10px ${FONT_FAMILY}`;
      const dw = ctx.measureText(dLabel).width + 12;
      const dx = clamp(cx - dw / 2, plotLeft, plotRight - dw);
      ctx.fillStyle = '#334155';
      ctx.beginPath();
      ctx.roundRect(dx, plotBottom + 2, dw, 15, 4);
      ctx.fill();
      ctx.fillStyle = '#f8fafc';
      ctx.textAlign = 'center';
      ctx.fillText(dLabel, dx + dw / 2, plotBottom + 10);
    }
  });

  // ── 포인터 좌표 → 데이터 좌표 ──
  const eventToPoint = useCallback((e) => {
    const canvas = canvasRef.current;
    const layout = layoutRef.current;
    if (!canvas || !layout) return null;
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const i = clamp(layout.indexAt(x), -0.4, layout.count - 1 + RIGHT_MARGIN_BARS - 0.2);
    const price = clamp(layout.priceAt(y), layout.min, layout.max);
    const inside = x >= layout.plotLeft && x <= layout.plotRight && y >= layout.priceTop && y <= layout.plotBottom;
    return { x, y, i, price, inside };
  }, []);

  const handlePointerMove = useCallback((e) => {
    const pt = eventToPoint(e);
    if (!pt) return;
    setHover(pt);
    if (tool === 'zone' && dragRef.current) {
      const anchor = dragRef.current.anchor;
      setDraft([anchor, { i: pt.i, price: pt.price }]);
    }
  }, [eventToPoint, tool, setDraft]);

  const handlePointerLeave = useCallback(() => {
    setHover(null);
  }, []);

  const handlePointerDown = useCallback((e) => {
    if (tool === 'select') {
      const pt = eventToPoint(e);
      if (pt) setHover(pt);
      return;
    }
    if (e.button != null && e.button !== 0) return;
    const pt = eventToPoint(e);
    if (!pt || !pt.inside) return;
    e.preventDefault();
    setHover(pt);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    const point = { i: pt.i, price: pt.price };

    if (tool === 'bos') {
      onAddDrawing?.({ type: 'bos', price: point.price, i: clamp(point.i, 0, count - 1) });
      return;
    }
    if (tool === 'channel' || tool === 'fib') {
      if (draftRef.current.length === 0) {
        setDraft([point]);
      } else {
        const p1 = draftRef.current[0];
        onAddDrawing?.({ type: tool, p1, p2: point });
        setDraft([]);
      }
      return;
    }
    if (tool === 'zone') {
      if (draftRef.current.length === 0) {
        dragRef.current = { startX: pt.x, startY: pt.y, anchor: point, isSecond: false };
        setDraft([point]);
      } else {
        dragRef.current = { startX: pt.x, startY: pt.y, anchor: draftRef.current[0], isSecond: true };
        // 두 번째 클릭 지점으로 바로 박스 확정 가능하도록 미리보기 갱신
        setDraft([draftRef.current[0], point]);
      }
    }
  }, [tool, eventToPoint, onAddDrawing, count, setDraft]);

  const handlePointerUp = useCallback((e) => {
    if (tool !== 'zone' || !dragRef.current) return;
    const drag = dragRef.current;
    dragRef.current = null;
    const pt = eventToPoint(e);
    if (!pt) {
      setDraft([]);
      return;
    }
    const moved = Math.hypot(pt.x - drag.startX, pt.y - drag.startY);
    if (draftRef.current.length >= 2 || moved > 6 || drag.isSecond) {
      let p2 = { i: pt.i, price: pt.price };
      const p1 = drag.anchor;
      if (Math.abs(p2.i - p1.i) < 0.5) p2 = { ...p2, i: clamp(p1.i + 4, 0, count - 1 + RIGHT_MARGIN_BARS - 1) };
      if (Math.abs(p2.price - p1.price) < Math.max(0.001, p1.price * 0.002)) {
        p2 = { ...p2, price: p1.price * 1.02 };
      }
      onAddDrawing?.({ type: 'zone', p1, p2 });
      setDraft([]);
    } else {
      // 클릭만 한 경우: 두 번째 클릭을 기다림
      setDraft([drag.anchor]);
    }
  }, [tool, eventToPoint, onAddDrawing, count, setDraft]);

  const cursor = tool === 'select' ? 'crosshair' : 'crosshair';

  return (
    <div
      ref={wrapRef}
      style={{
        position: 'relative',
        width: '100%',
        height,
        borderRadius: 12,
        overflow: 'hidden',
        background: COLORS.bg,
      }}
    >
      <canvas
        ref={canvasRef}
        role="img"
        aria-label={t('일봉 캔들차트와 프라이스 액션 분석 오버레이', 'Daily candlestick chart with price action analysis overlays')}
        style={{
          width: '100%',
          height: '100%',
          display: 'block',
          cursor,
          touchAction: tool === 'select' ? 'pan-y' : 'none',
          userSelect: 'none',
        }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onPointerLeave={handlePointerLeave}
      />
    </div>
  );
}

export default CandleChart;
