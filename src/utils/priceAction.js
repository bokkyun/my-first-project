/**
 * 프라이스 액션 자동 분석 (BOS · 추세 채널 · 되돌림 진입 구간 · 피보나치 목표가)
 *
 * 입력: 일봉 OHLCV 배열 [{ date, open, high, low, close, volume }]
 * 출력: 차트에 그릴 좌표(봉 인덱스 / 가격)와 요약 패널용 수치
 */

export const FIB_LEVELS = [0, 0.786, 1, 1.272, 1.414];
export const FIB_TARGET_FROM = 1.272;
export const FIB_TARGET_TO = 1.414;

/** 자동 분석에 쓰는 봉 수. 화면에 몇 봉을 보여주든 분석은 항상 이 기간으로 한다. */
export const ANALYSIS_BARS = 120;

/** 돌파 거래량 확인: 돌파 봉 직전 몇 봉 평균 거래량과 비교할지 */
export const BREAKOUT_VOLUME_PERIOD = 20;
/** 돌파 거래량 확인: 돌파 봉 거래량 ÷ 직전 20봉 평균 거래량이 이 배수 이상이면 거래량 확인 */
export const BREAKOUT_VOLUME_MIN_RATIO = 1.5;

function clamp(value, lo, hi) {
  return Math.min(hi, Math.max(lo, value));
}

/** 네이버 일봉 배열([YYYYMMDD, 시, 고, 저, 종, 거래량])을 공통 객체로 변환 */
export function toCandle(row) {
  if (Array.isArray(row)) {
    const raw = String(row[0] ?? '');
    const date = raw.length === 8 ? `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}` : raw;
    return {
      date,
      open: Number(row[1]),
      high: Number(row[2]),
      low: Number(row[3]),
      close: Number(row[4]),
      volume: Number(row[5]) || 0,
    };
  }
  return {
    date: String(row?.date ?? ''),
    open: Number(row?.open),
    high: Number(row?.high),
    low: Number(row?.low),
    close: Number(row?.close),
    volume: Number(row?.volume) || 0,
  };
}

export function isValidCandle(c) {
  return c
    && Number.isFinite(c.open) && Number.isFinite(c.high)
    && Number.isFinite(c.low) && Number.isFinite(c.close)
    && c.high >= c.low && c.close > 0;
}

/** ATR(14) 배열 */
function computeAtr(candles, period = 14) {
  const n = candles.length;
  const tr = new Array(n);
  for (let i = 0; i < n; i += 1) {
    const c = candles[i];
    const prevClose = i > 0 ? candles[i - 1].close : c.open;
    tr[i] = Math.max(c.high - c.low, Math.abs(c.high - prevClose), Math.abs(c.low - prevClose));
  }
  const out = new Array(n);
  let atr = 0;
  for (let i = 0; i < n; i += 1) {
    if (i < period) {
      atr += tr[i];
      out[i] = atr / (i + 1);
    } else {
      atr = (atr * (period - 1) + tr[i]) / period;
      out[i] = atr;
    }
  }
  return out;
}

/** 중앙값 ATR 비율(변동성) */
function medianAtrRatio(candles, atr) {
  const n = candles.length;
  const from = Math.max(0, n - 120);
  const ratios = [];
  for (let i = from; i < n; i += 1) {
    if (candles[i].close > 0) ratios.push(atr[i] / candles[i].close);
  }
  if (ratios.length === 0) return 0.02;
  ratios.sort((a, b) => a - b);
  return ratios[Math.floor(ratios.length / 2)];
}

/**
 * 스윙 고점/저점(Pivot High/Low) 탐지
 * 좌우 k봉 중 가장 높은/낮은 지점을 고르고, 같은 종류가 연달아 나오면 더 극단적인 쪽만 남깁니다.
 * 너무 작은 움직임(변동성 대비)은 걸러 추세 구조만 남깁니다.
 */
function detectPivots(candles, atr, k = 3) {
  const n = candles.length;
  if (n < 2 * k + 3) return [];
  const minMove = clamp(medianAtrRatio(candles, atr) * 1.25, 0.02, 0.06);

  const raw = [];
  for (let i = k; i < n - k; i += 1) {
    const c = candles[i];
    let isHigh = true;
    let isLow = true;
    for (let j = i - k; j <= i + k; j += 1) {
      if (j === i) continue;
      const o = candles[j];
      if (j < i) {
        if (o.high > c.high) isHigh = false;
        if (o.low < c.low) isLow = false;
      } else {
        // 같은 가격이 뒤에 또 나오면 뒤쪽 봉을 pivot으로 잡도록 엄격 비교
        if (o.high >= c.high) isHigh = false;
        if (o.low <= c.low) isLow = false;
      }
    }
    if (isHigh) raw.push({ index: i, price: c.high, type: 'high' });
    if (isLow) raw.push({ index: i, price: c.low, type: 'low' });
  }
  raw.sort((a, b) => a.index - b.index);

  const pivots = [];
  for (const p of raw) {
    const last = pivots[pivots.length - 1];
    if (!last) {
      pivots.push({ ...p });
      continue;
    }
    if (last.type === p.type) {
      const moreExtreme = p.type === 'high' ? p.price > last.price : p.price < last.price;
      if (moreExtreme) pivots[pivots.length - 1] = { ...p };
      continue;
    }
    const move = Math.abs(p.price - last.price) / Math.max(last.price, 1);
    if (move < minMove) continue;
    pivots.push({ ...p });
  }
  return pivots;
}

function lastTwo(pivots, type) {
  const list = pivots.filter((p) => p.type === type);
  if (list.length < 2) return null;
  return [list[list.length - 2], list[list.length - 1]];
}

/**
 * 추세 채널
 * - 상승 추세: 최근 두 스윙 저점을 잇는 기울기로 하단선을 긋고, 그 구간 고가의 최대 이격만큼 위에 평행 상단선
 * - 하락 추세: 최근 두 스윙 고점을 잇는 기울기로 상단선을 긋고, 저가의 최소 이격만큼 아래에 평행 하단선
 * - 추세가 불분명하면 최근 종가 선형회귀 채널
 */
function buildChannel(candles, pivots, trend) {
  const n = candles.length;
  if (n < 12) return null;

  const make = (anchorIndex, anchorPrice, slope, fromIndex) => {
    const baseAt = (i) => anchorPrice + slope * (i - anchorIndex);
    let upperOffset = -Infinity;
    let lowerOffset = Infinity;
    for (let i = fromIndex; i < n; i += 1) {
      const c = candles[i];
      upperOffset = Math.max(upperOffset, c.high - baseAt(i));
      lowerOffset = Math.min(lowerOffset, c.low - baseAt(i));
    }
    if (!Number.isFinite(upperOffset) || !Number.isFinite(lowerOffset)) return null;
    const width = upperOffset - lowerOffset;
    if (width <= 0) return null;
    return {
      anchorIndex,
      anchorPrice,
      slope,
      upperOffset,
      lowerOffset,
      startIndex: fromIndex,
      endIndex: n - 1,
      baseAt,
      lowerAt: (i) => baseAt(i) + lowerOffset,
      midAt: (i) => baseAt(i) + (lowerOffset + upperOffset) / 2,
      upperAt: (i) => baseAt(i) + upperOffset,
      kind: 'pivot',
    };
  };

  if (trend === 'up') {
    const lows = lastTwo(pivots, 'low');
    if (lows) {
      const [l1, l2] = lows;
      if (l2.price > l1.price && l2.index > l1.index && l1.index >= n - 1 - 130) {
        const slope = (l2.price - l1.price) / (l2.index - l1.index);
        const ch = make(l1.index, l1.price, slope, l1.index);
        if (ch && ch.upperOffset - ch.lowerOffset < ch.upperAt(n - 1) * 0.9) return ch;
      }
    }
  }
  if (trend === 'down') {
    const highs = lastTwo(pivots, 'high');
    if (highs) {
      const [h1, h2] = highs;
      if (h2.price < h1.price && h2.index > h1.index && h1.index >= n - 1 - 130) {
        const slope = (h2.price - h1.price) / (h2.index - h1.index);
        const ch = make(h1.index, h1.price, slope, h1.index);
        if (ch && ch.upperOffset - ch.lowerOffset < ch.upperAt(n - 1) * 0.9) return ch;
      }
    }
  }

  // 선형회귀 채널
  const from = Math.max(0, n - 70);
  const count = n - from;
  let sx = 0;
  let sy = 0;
  let sxx = 0;
  let sxy = 0;
  for (let i = from; i < n; i += 1) {
    const x = i - from;
    const y = candles[i].close;
    sx += x;
    sy += y;
    sxx += x * x;
    sxy += x * y;
  }
  const denom = count * sxx - sx * sx;
  if (!denom) return null;
  const slope = (count * sxy - sx * sy) / denom;
  const intercept = (sy - slope * sx) / count;
  const midX = (count - 1) / 2;
  const anchorIndex = from + midX;
  const anchorPrice = intercept + slope * midX;
  const ch = make(anchorIndex, anchorPrice, slope, from);
  if (ch) ch.kind = 'regression';
  return ch;
}

/**
 * BOS (Break of Structure): 스윙 고점을 종가로 돌파한 가장 최근 사건
 * 돌파한 스윙 고점이 없으면 아직 안 깨진 최근 스윙 고점을 '대기 저항'으로 돌려줍니다.
 */
function detectBos(candles, pivots) {
  const n = candles.length;
  const confirmBars = 3;
  const events = [];
  for (const p of pivots) {
    if (p.type !== 'high') continue;
    for (let b = p.index + confirmBars; b < n; b += 1) {
      if (candles[b].close > p.price) {
        events.push({ level: p.price, pivotIndex: p.index, breakIndex: b });
        break;
      }
    }
  }
  if (events.length > 0) {
    events.sort((a, b) => (b.breakIndex - a.breakIndex) || (b.pivotIndex - a.pivotIndex));
    const best = events[0];
    const recentEnough = best.breakIndex >= n - 1 - 45;
    const stillHolding = candles[n - 1].close >= best.level * 0.995;
    if (recentEnough && stillHolding) {
      return { ...best, broken: true };
    }
  }
  // 아직 돌파되지 않은 최근 스윙 고점 (현재가 위)
  const lastClose = candles[n - 1].close;
  const highs = pivots.filter((p) => p.type === 'high');
  let pending = null;
  for (let i = highs.length - 1; i >= 0; i -= 1) {
    if (highs[i].price > lastClose && highs[i].index < n - confirmBars) {
      pending = highs[i];
      break;
    }
  }
  if (!pending && highs.length > 0) pending = highs[highs.length - 1];
  if (!pending) return null;
  return { level: pending.price, pivotIndex: pending.index, breakIndex: null, broken: false };
}

/**
 * 돌파 거래량 확인
 * - 돌파 봉(breakIndex)의 거래량 ÷ 직전 period봉 평균 거래량 = ratio
 * - ratio >= minRatio 이면 거래량 확인(ok = true), 미만이면 ok = false
 * - breakIndex가 유효하지 않거나 직전 봉이 period개보다 적으면 null
 * - 직전 평균 거래량이 0 이하이면 ratio = null, ok = null
 * 반환: { breakIndex, volume, avgVolume, ratio, minRatio, ok }
 */
export function computeBreakoutVolume(
  candles,
  breakIndex,
  { period = BREAKOUT_VOLUME_PERIOD, minRatio = BREAKOUT_VOLUME_MIN_RATIO } = {},
) {
  const list = Array.isArray(candles) ? candles : [];
  const n = list.length;
  if (!Number.isInteger(breakIndex) || breakIndex < 0 || breakIndex >= n) return null;
  if (!Number.isInteger(period) || period <= 0 || breakIndex < period) return null;
  const volume = Number(list[breakIndex]?.volume);
  if (!Number.isFinite(volume)) return null;
  let sum = 0;
  for (let i = breakIndex - period; i < breakIndex; i += 1) {
    const v = Number(list[i]?.volume);
    if (!Number.isFinite(v)) return null;
    sum += v;
  }
  const avgVolume = sum / period;
  if (!Number.isFinite(avgVolume)) return null;
  const ratio = avgVolume > 0 ? volume / avgVolume : null;
  const ok = ratio == null ? null : ratio >= minRatio;
  return { breakIndex, volume, avgVolume, ratio, minRatio, ok };
}

function argMax(arr, from, to, key) {
  let idx = from;
  for (let i = from + 1; i <= to; i += 1) {
    if (arr[i][key] > arr[idx][key]) idx = i;
  }
  return idx;
}

function argMin(arr, from, to, key) {
  let idx = from;
  for (let i = from + 1; i <= to; i += 1) {
    if (arr[i][key] < arr[idx][key]) idx = i;
  }
  return idx;
}

/** 피보나치 수평선 (저점 = 0, 고점 = 1) */
function buildFib(candles, lowIndex, highIndex) {
  const n = candles.length;
  let li = clamp(lowIndex, 0, n - 1);
  let hi = clamp(highIndex, 0, n - 1);
  let low = candles[li].low;
  let high = candles[hi].high;
  if (!(high > low)) {
    // 전체 구간에서 가장 큰 상승 폭(최저점 이후 최고점)으로 대체
    li = argMin(candles, 0, n - 1, 'low');
    hi = argMax(candles, li, n - 1, 'high');
    low = candles[li].low;
    high = candles[hi].high;
  }
  if (!(high > low)) return null;
  const range = high - low;
  const levels = FIB_LEVELS.map((ratio) => ({
    ratio,
    price: low + ratio * range,
    isTarget: ratio >= FIB_TARGET_FROM - 1e-9,
  }));
  return {
    low,
    high,
    lowIndex: li,
    highIndex: hi,
    startIndex: Math.min(li, hi),
    levels,
    target1: low + FIB_TARGET_FROM * range,
    target2: low + FIB_TARGET_TO * range,
  };
}

/** 통화 코드 정규화 ('USD' | 'KRW') */
export function normalizeCurrency(currency) {
  return String(currency || 'KRW').trim().toUpperCase() === 'USD' ? 'USD' : 'KRW';
}

/**
 * 가격 크기에 맞춘 표시 소수 자릿수
 * - 국내 주식(1,000원 이상)은 정수, 100원대는 소수 1자리 · 도지코인(수십 원)·페페(0.00x원) 같은 저가 코인도 0원으로 뭉개지지 않게 자릿수를 늘린다
 * - 미국주식(USD): $1 이상은 항상 소수 2자리($195.40), $1 미만은 더 상세히
 */
export function priceDecimals(price, currency = 'KRW') {
  const abs = Math.abs(Number(price));
  if (normalizeCurrency(currency) === 'USD') {
    if (!Number.isFinite(abs)) return 2;
    if (abs >= 1) return 2;
    if (abs >= 0.1) return 3;
    if (abs >= 0.01) return 4;
    if (abs >= 0.001) return 5;
    if (abs >= 0.0001) return 6;
    if (abs >= 0.00001) return 7;
    return 8;
  }
  if (!Number.isFinite(abs)) return 0;
  if (abs >= 1000) return 0;
  if (abs >= 100) return 1;
  if (abs >= 10) return 2;
  if (abs >= 1) return 3;
  if (abs >= 0.1) return 4;
  if (abs >= 0.01) return 5;
  if (abs >= 0.001) return 6;
  if (abs >= 0.0001) return 7;
  return 8;
}

export function roundPrice(price, currency = 'KRW') {
  if (!Number.isFinite(price)) return price;
  if (normalizeCurrency(currency) === 'USD') {
    // 미국주식은 KRX 호가단위(10원 등) 반올림을 쓰지 않는다 — 달러는 소수 2자리(저가주는 더 상세히)
    const factor = 10 ** Math.max(2, priceDecimals(price, 'USD'));
    return Math.round((price + Number.EPSILON) * factor) / factor;
  }
  if (price >= 100000) return Math.round(price / 10) * 10;
  const factor = 10 ** priceDecimals(price);
  return Math.round(price * factor) / factor;
}

// ── Bull Flag / 삼각수렴(Pennant) 탐지 ──
export const BULL_FLAG_PARAMS = {
  POLE_MIN: 5, // 깃대 최소 봉 수
  POLE_MAX: 25, // 깃대 최대 봉 수
  FLAG_MIN: 5, // 깃발(수렴) 최소 봉 수
  FLAG_MAX: 25, // 깃발(수렴) 최대 봉 수
  MIN_GAIN_PCT: 12, // 깃대 최소 상승률(%)
  MAX_UPPER_SLOPE_PCT: 0.2, // 봉당 상승률 상한(%): 상단 저항선은 수평~완만한 하락
  MIN_LOWER_SLOPE_PCT: -0.5, // 봉당 하락률 하한(%): 하단 지지선은 상승~완만한 눌림
  MAX_RETRACE: 0.5, // 깃대 상승폭 대비 최대 되돌림
  MAX_WIDTH_RATIO: 0.5, // 깃발 폭 / 깃대 높이
  MAX_SHRINK: 1.05, // 종료 폭 / 시작 폭 (수렴 또는 유지)
  BREAKOUT_BUFFER: 0.002, // 돌파 판정 완충(0.2%)
};

/**
 * Bull Flag · 삼각수렴 패턴 탐지
 * - 깃대(Flagpole): 5~25봉 동안 저점 대비 +12% 이상 급등한 임펄스
 * - 깃발/삼각수렴(Flag/Pennant): 그 직후 5~25봉, 고점은 완만히 낮아지거나 수평이고
 *   저점은 높아지거나 완만히 눌리며 변동폭이 좁아지는 구간
 * - 상태: 최근 종가가 수렴 상단선을 돌파 → 'breakout', 수렴 구간 안 → 'forming', 해당 없음 → null
 * 반환: { status, statusLabel, poleStartIdx, poleEndIdx, poleGainPct, upperLine, lowerLine, breakoutPrice, targetPrice }
 *   (목표가 = 돌파 기준선 + 깃대 상승폭)
 */
export function detectBullFlag(candles, currency = 'KRW', lang = 'ko') {
  const P = BULL_FLAG_PARAMS;
  const list = (candles || []).filter(isValidCandle);
  const n = list.length;
  if (n < P.POLE_MIN + P.FLAG_MIN) return null;

  const lastIdx = n - 1;
  const lastClose = list[lastIdx].close;

  /** 최소제곱 기울기 + 고가 최대 잔차(외곽 저항선) / 저가 최소 잔차(외곽 지지선) */
  const fitEnvelope = (from, to) => {
    const m = to - from + 1;
    if (m < 2) return null;
    const slopeOf = (key) => {
      let sx = 0;
      let sy = 0;
      let sxx = 0;
      let sxy = 0;
      for (let i = from; i <= to; i += 1) {
        const x = i - from;
        const y = list[i][key];
        sx += x;
        sy += y;
        sxx += x * x;
        sxy += x * y;
      }
      const denom = m * sxx - sx * sx;
      if (!denom) return null;
      const slope = (m * sxy - sx * sy) / denom;
      const intercept = (sy - slope * sx) / m;
      return { slope, intercept };
    };
    const upFit = slopeOf('high');
    const loFit = slopeOf('low');
    if (!upFit || !loFit) return null;
    let upOffset = -Infinity;
    let loOffset = Infinity;
    for (let i = from; i <= to; i += 1) {
      upOffset = Math.max(upOffset, list[i].high - (upFit.intercept + upFit.slope * (i - from)));
      loOffset = Math.min(loOffset, list[i].low - (loFit.intercept + loFit.slope * (i - from)));
    }
    return {
      upper: { slope: upFit.slope, at: (i) => upFit.intercept + upOffset + upFit.slope * (i - from) },
      lower: { slope: loFit.slope, at: (i) => loFit.intercept + loOffset + loFit.slope * (i - from) },
    };
  };

  const minPoleEnd = Math.max(P.POLE_MIN - 1, lastIdx - P.FLAG_MAX);
  const maxPoleEnd = lastIdx - P.FLAG_MIN;

  for (let poleEnd = maxPoleEnd; poleEnd >= minPoleEnd; poleEnd -= 1) {
    const flagStart = poleEnd + 1;
    const flagBars = lastIdx - poleEnd;
    if (flagBars < P.FLAG_MIN || flagBars > P.FLAG_MAX) continue;

    // 깃발 구간(마지막 봉 제외)의 최고 고가 — 깃대 고점이 이보다 높아야 함
    let priorFlagHigh = -Infinity;
    for (let i = flagStart; i < lastIdx; i += 1) priorFlagHigh = Math.max(priorFlagHigh, list[i].high);
    const poleHigh = list[poleEnd].high;
    if (poleHigh < priorFlagHigh) continue;

    // 깃대 시작: 5~25봉 전 구간 중 최저 저점
    const startFrom = Math.max(0, poleEnd - P.POLE_MAX + 1);
    const startTo = poleEnd - P.POLE_MIN + 1;
    if (startTo < startFrom) continue;
    let poleStart = startFrom;
    for (let i = startFrom + 1; i <= startTo; i += 1) {
      if (list[i].low < list[poleStart].low) poleStart = i;
    }
    let maxHighInPole = 0;
    for (let i = poleStart; i <= poleEnd; i += 1) maxHighInPole = Math.max(maxHighInPole, list[i].high);
    if (poleHigh < maxHighInPole) continue;

    const poleLow = list[poleStart].low;
    if (!(poleLow > 0)) continue;
    const poleHeight = poleHigh - poleLow;
    if (!(poleHeight > 0)) continue;
    const gainPct = (poleHeight / poleLow) * 100;
    if (gainPct < P.MIN_GAIN_PCT) continue;

    // 깃대 임펄스: 종가 기준 최대 되돌림 ≤ 깃대 높이의 50%, 고점 근처에서 마감
    let runClose = poleLow;
    let maxDrop = 0;
    for (let i = poleStart; i <= poleEnd; i += 1) {
      runClose = Math.max(runClose, list[i].close);
      maxDrop = Math.max(maxDrop, runClose - list[i].close);
    }
    if (maxDrop > poleHeight * 0.5) continue;
    if (poleHigh - list[poleEnd].close > poleHeight * 0.5) continue;

    // 깃발 되돌림 제한: 깃대 상승폭의 50% 이상 되돌리면 패턴 실패
    let flagLow = Infinity;
    for (let i = flagStart; i <= lastIdx; i += 1) flagLow = Math.min(flagLow, list[i].low);
    if (flagLow < poleLow + poleHeight * (1 - P.MAX_RETRACE)) continue;

    // 수렴 추세선: 깃발 구간(마지막 봉 제외)의 고가/저가 외곽선을 구해 마지막 봉까지 연장
    const fitEnd = lastIdx - 1;
    if (fitEnd - flagStart + 1 < 4) continue;
    const env = fitEnvelope(flagStart, fitEnd);
    if (!env) continue;
    const { upper, lower } = env;

    const avgPrice = list[fitEnd].close || list[fitEnd].high;
    const upperSlopePct = (upper.slope / avgPrice) * 100;
    const lowerSlopePct = (lower.slope / avgPrice) * 100;
    if (upperSlopePct > P.MAX_UPPER_SLOPE_PCT) continue; // 상단 저항선 기울기 ≤ 0.002(봉당)
    if (lowerSlopePct < P.MIN_LOWER_SLOPE_PCT) continue;
    if (lowerSlopePct < upperSlopePct - 1e-9) continue; // 하단이 상단보다 더 기울면 수렴 아님

    const widthStart = upper.at(flagStart) - lower.at(flagStart);
    const widthEnd = upper.at(lastIdx) - lower.at(lastIdx);
    if (!(widthStart > 0) || !(widthEnd > 0)) continue;
    if (widthEnd > widthStart * P.MAX_SHRINK) continue; // 변동폭이 줄어들거나 유지
    if (widthEnd > poleHeight * P.MAX_WIDTH_RATIO) continue; // 깃발 폭이 깃대 대비 좁음

    const breakoutPriceRaw = upper.at(lastIdx);
    let status = null;
    if (lastClose > breakoutPriceRaw * (1 + P.BREAKOUT_BUFFER)) {
      const prevClose = list[lastIdx - 1].close;
      const prevUpper = upper.at(lastIdx - 1);
      if (prevClose <= prevUpper * (1 + P.BREAKOUT_BUFFER)) status = 'breakout';
    } else if (lastClose >= lower.at(lastIdx) && lastClose <= breakoutPriceRaw * (1 + P.BREAKOUT_BUFFER)) {
      status = 'forming';
    }
    if (!status) continue;
    if (status !== 'breakout' && list[lastIdx].high > poleHigh) continue;

    return {
      status,
      statusLabel: status === 'breakout'
        ? (lang === 'en' ? '🚩 Bull flag breakout' : '🚩 상승 깃발 돌파')
        : (lang === 'en' ? '🚩 Bull flag forming' : '🚩 상승 깃발 수렴 중'),
      poleStartIdx: poleStart,
      poleEndIdx: poleEnd,
      poleGainPct: Math.round(gainPct * 10) / 10,
      upperLine: [
        { idx: flagStart, price: roundPrice(upper.at(flagStart), currency) },
        { idx: lastIdx, price: roundPrice(breakoutPriceRaw, currency) },
      ],
      lowerLine: [
        { idx: flagStart, price: roundPrice(lower.at(flagStart), currency) },
        { idx: lastIdx, price: roundPrice(lower.at(lastIdx), currency) },
      ],
      breakoutPrice: roundPrice(breakoutPriceRaw, currency),
      targetPrice: roundPrice(breakoutPriceRaw + poleHeight, currency),
    };
  }
  return null;
}

// ── FVG (Fair Value Gap, 페어 밸류 갭) 탐지 ──
// 3봉 패턴의 가운데 봉이 급등·급락 임펄스일 때 앞봉과 뒤봉 사이에 생기는 가격 공백.
// - 불리시(상승): 앞봉 고가 < 뒤봉 저가 → 갭 구간 [앞봉 고가, 뒤봉 저가]
// - 베어리시(하락): 앞봉 저가 > 뒤봉 고가 → 갭 구간 [뒤봉 고가, 앞봉 저가]
// 유효(미충족) 판정: 이후 봉이 갭을 '완전히' 메우면(불리시는 저가가 갭 아래 끝 이하,
// 베어리시는 고가가 갭 위 끝 이상) 무효 처리한다. 50%만 메운 상태(갭 중간값까지 되돌림)는
// 트레이딩뷰 등 차트 라이브러리 관례대로 미충족 FVG로 유지한다.
export const FVG_LOOKBACK = ANALYSIS_BARS;
export const FVG_MAX_COUNT = 5;

export function detectFvg(candles, { lookback = FVG_LOOKBACK, entry = null } = {}) {
  const list = Array.isArray(candles) ? candles : [];
  const n = list.length;
  if (n < 3) return [];
  const window = Math.max(3, Number.isFinite(Number(lookback)) ? Number(lookback) : FVG_LOOKBACK);
  const from = Math.max(1, n - window);
  const entryLow = Number.isFinite(entry?.low) ? entry.low : null;
  const entryHigh = Number.isFinite(entry?.high) ? entry.high : null;
  const out = [];

  for (let i = from; i < n - 1; i += 1) {
    const prev = list[i - 1];
    const mid = list[i];
    const next = list[i + 1];
    if (!isValidCandle(prev) || !isValidCandle(mid) || !isValidCandle(next)) continue;
    let direction = null;
    let low = 0;
    let high = 0;
    if (prev.high < next.low) {
      direction = 'bullish';
      low = prev.high;
      high = next.low;
    } else if (prev.low > next.high) {
      direction = 'bearish';
      low = next.high;
      high = prev.low;
    }
    if (!direction || !(high > low)) continue;

    // 갭 확정 봉(i+1) 다음 봉부터 갭을 얼마나 메웠는지 확인
    let filled = false;
    let filledAtIndex = null;
    let deepest = direction === 'bullish' ? Infinity : -Infinity;
    for (let j = i + 2; j < n; j += 1) {
      const c = list[j];
      if (direction === 'bullish') {
        deepest = Math.min(deepest, c.low);
        if (c.low <= low) {
          filled = true;
          filledAtIndex = j;
          break;
        }
      } else {
        deepest = Math.max(deepest, c.high);
        if (c.high >= high) {
          filled = true;
          filledAtIndex = j;
          break;
        }
      }
    }
    const fillExtent = Number.isFinite(deepest)
      ? (direction === 'bullish' ? (high - deepest) / (high - low) : (deepest - low) / (high - low))
      : 0;
    const fillRatio = filled ? 1 : Math.round(clamp(fillExtent, 0, 1) * 100) / 100;

    out.push({
      direction,
      low,
      high,
      startIndex: i - 1, // 3봉 패턴의 앞봉
      patternIndex: i, // 가운데 임펄스 봉
      createdAtIndex: i + 1, // 갭을 확정한 뒤봉 (차트 박스는 이 봉부터)
      endIndex: filled ? filledAtIndex : n - 1, // 유효 구간 끝 (미충족이면 현재 봉까지)
      createdDate: next.date || null,
      filled,
      filledAtIndex,
      filledDate: filledAtIndex != null ? (list[filledAtIndex]?.date || null) : null,
      fillRatio,
      overlapsEntry: entryLow != null && entryHigh != null && low < entryHigh && high > entryLow,
    });
  }

  // 최신(갭 확정 봉이 뒤일수록) 먼저
  out.sort((a, b) => (b.createdAtIndex - a.createdAtIndex) || (b.patternIndex - a.patternIndex));
  return out;
}

/**
 * 특정 가격에 샀을 때의 손익비.
 * state: 'ok' | 'belowStop'(이미 손절가 이하) | 'pastTarget'(이미 1차 목표 이상)
 */
export function riskRewardAt(price, stop, target1, target2, currency = 'KRW') {
  if (![price, stop, target1, target2].every(Number.isFinite)) return null;
  const risk = price - stop;
  const reward1 = target1 - price;
  const reward2 = target2 - price;
  const state = risk <= 0 ? 'belowStop' : reward1 <= 0 ? 'pastTarget' : 'ok';
  return {
    entry: roundPrice(price, currency),
    risk: roundPrice(risk, currency),
    reward1: roundPrice(reward1, currency),
    reward2: roundPrice(reward2, currency),
    ratio1: state === 'ok' ? reward1 / risk : null,
    ratio2: risk > 0 && reward2 > 0 ? reward2 / risk : null,
    state,
  };
}

/**
 * 분석 결과의 봉 인덱스를 화면에 보이는 구간 기준으로 옮긴다. 가격 값은 바뀌지 않는다.
 * offset = (보이는 봉 수) - (분석한 봉 수)
 */
export function shiftAnalysis(analysis, offset) {
  if (!analysis || !offset) return analysis;
  const move = (i) => (Number.isFinite(i) ? i + offset : i);
  const { channel, bos, entry, fib, bullFlag, fvgs } = analysis;
  const moveLine = (line) => line.map((p) => ({ ...p, idx: move(p.idx) }));
  return {
    ...analysis,
    pivots: analysis.pivots.map((p) => ({ ...p, index: move(p.index) })),
    channel: channel && {
      ...channel,
      anchorIndex: move(channel.anchorIndex),
      // 시작점이 화면 왼쪽 밖이면 첫 봉부터 그려 기울기가 틀어지지 않게 한다
      startIndex: Math.max(0, move(channel.startIndex)),
      endIndex: move(channel.endIndex),
      baseAt: (i) => channel.baseAt(i - offset),
      lowerAt: (i) => channel.lowerAt(i - offset),
      midAt: (i) => channel.midAt(i - offset),
      upperAt: (i) => channel.upperAt(i - offset),
    },
    bos: bos && { ...bos, pivotIndex: move(bos.pivotIndex), breakIndex: move(bos.breakIndex) },
    volumeCheck: analysis.volumeCheck && {
      ...analysis.volumeCheck,
      breakIndex: move(analysis.volumeCheck.breakIndex),
    },
    entry: entry && {
      ...entry,
      startIndex: move(entry.startIndex),
      endIndex: move(entry.endIndex),
      lowIndex: move(entry.lowIndex),
    },
    fib: fib && {
      ...fib,
      lowIndex: move(fib.lowIndex),
      highIndex: move(fib.highIndex),
      startIndex: move(fib.startIndex),
    },
    bullFlag: bullFlag && {
      ...bullFlag,
      poleStartIdx: move(bullFlag.poleStartIdx),
      poleEndIdx: move(bullFlag.poleEndIdx),
      upperLine: moveLine(bullFlag.upperLine),
      lowerLine: moveLine(bullFlag.lowerLine),
    },
    fvgs: (fvgs || []).map((f) => ({
      ...f,
      startIndex: move(f.startIndex),
      patternIndex: move(f.patternIndex),
      createdAtIndex: move(f.createdAtIndex),
      endIndex: move(f.endIndex),
      filledAtIndex: move(f.filledAtIndex),
    })),
  };
}

/**
 * 전체 자동 분석
 */
export function analyzePriceAction(candles, { currency: rawCurrency = 'KRW', lang = 'ko' } = {}) {
  const currency = normalizeCurrency(rawCurrency);
  const en = lang === 'en';
  const list = (candles || []).filter(isValidCandle);
  const n = list.length;
  if (n < 20) return null;

  const atr = computeAtr(list, 14);
  const lastAtr = atr[n - 1];
  const currentPrice = list[n - 1].close;
  const pivots = detectPivots(list, atr, 3);

  const highs = pivots.filter((p) => p.type === 'high');
  const lows = pivots.filter((p) => p.type === 'low');
  let trend = 'range';
  if (highs.length >= 2 && lows.length >= 2) {
    const [h1, h2] = highs.slice(-2);
    const [l1, l2] = lows.slice(-2);
    if (h2.price > h1.price && l2.price > l1.price) trend = 'up';
    else if (h2.price < h1.price && l2.price < l1.price) trend = 'down';
  } else if (highs.length >= 1 && lows.length >= 1) {
    const lastLow = lows[lows.length - 1];
    const lastHigh = highs[highs.length - 1];
    if (lastHigh.index > lastLow.index && currentPrice > lastHigh.price) trend = 'up';
    else if (lastLow.index > lastHigh.index && currentPrice < lastLow.price) trend = 'down';
  }
  const trendLabel = en
    ? (trend === 'up' ? 'Uptrend' : trend === 'down' ? 'Downtrend' : 'Range')
    : (trend === 'up' ? '상승 추세' : trend === 'down' ? '하락 추세' : '박스권');

  const channel = buildChannel(list, pivots, trend);
  let bos = detectBos(list, pivots);
  const bullFlag = detectBullFlag(list, currency, lang);

  // ── 돌파 거래량 확인: 돌파가 완료되면 돌파 봉 거래량 ÷ 직전 20봉 평균 ──
  // 돌파 전(대기) 상태에서는 volumeCheck = null
  const volumeCheck = bos && bos.broken && bos.breakIndex != null
    ? computeBreakoutVolume(list, bos.breakIndex)
    : null;
  if (bos && bos.broken) {
    bos = {
      ...bos,
      volumeRatio: volumeCheck ? volumeCheck.ratio : null,
      volumeOk: volumeCheck ? volumeCheck.ok : null,
    };
  }

  // ── BOS 이후 임펄스 구간(저점 → 고점)으로 피보나치 계산 ──
  let legLowIndex = null;
  let legHighIndex = null;
  if (bos && bos.broken) {
    // 돌파 직전의 마지막 스윙 저점 (없으면 이전 스윙 고점 ~ 돌파 봉 사이 최저점)
    const lowsBefore = lows.filter((p) => p.index < bos.breakIndex);
    if (lowsBefore.length > 0 && lowsBefore[lowsBefore.length - 1].index < bos.breakIndex) {
      legLowIndex = lowsBefore[lowsBefore.length - 1].index;
    } else {
      const from = Math.max(0, Math.min(bos.pivotIndex, bos.breakIndex - 1));
      legLowIndex = argMin(list, from, Math.max(from, bos.breakIndex - 1), 'low');
    }
    legHighIndex = argMax(list, bos.breakIndex, n - 1, 'high');
  } else {
    // BOS가 없으면 최근 스윙 저점 → 이후 최고점
    const lowsBefore = lows.filter((p) => p.index < n - 1);
    if (lowsBefore.length > 0) {
      legLowIndex = lowsBefore[lowsBefore.length - 1].index;
      legHighIndex = argMax(list, legLowIndex, n - 1, 'high');
    } else {
      legLowIndex = argMin(list, 0, n - 1, 'low');
      legHighIndex = argMax(list, legLowIndex, n - 1, 'high');
    }
  }
  let fib = buildFib(list, legLowIndex, legHighIndex);
  if (fib && fib.high >= n - 1 && fib.highIndex === n - 1) {
    // 마지막 봉 고점을 아직 확정하지 않은 경우 그대로 사용 (의미 있는 최신 고점)
  }

  // ── Entry Long (돌파 직전 눌림/오더블록 구간) ──
  let entry = null;
  if (bos && bos.broken) {
    const pbFrom = clamp(bos.pivotIndex, 0, n - 1);
    const pbTo = Math.max(pbFrom, bos.breakIndex - 1);
    const lowIdx = argMin(list, pbFrom, pbTo, 'low');
    const zoneLow = list[lowIdx].low;
    // 눌림 저점 직후 2~3봉(베이스)의 몸통(시가/종가 중 큰 값)을 기준으로 박스 상단을 잡음
    const baseTo = Math.min(bos.breakIndex - 1, lowIdx + 2);
    let baseTop = -Infinity;
    for (let i = lowIdx; i <= baseTo; i += 1) {
      baseTop = Math.max(baseTop, Math.max(list[i].open, list[i].close));
    }
    let zoneHigh = Math.min(bos.level, baseTop);
    if (!Number.isFinite(zoneHigh) || zoneHigh <= zoneLow) {
      zoneHigh = Math.min(bos.level, zoneLow + Math.max(lastAtr, (bos.level - zoneLow) * 0.5));
    }
    if (zoneHigh <= zoneLow) zoneHigh = zoneLow + Math.max(lastAtr * 0.5, zoneLow * 0.01);
    entry = {
      low: zoneLow,
      high: zoneHigh,
      startIndex: Math.max(0, lowIdx - 1),
      endIndex: n - 1,
      lowIndex: lowIdx,
      confirmed: true,
      label: en ? 'Pullback Buy Zone' : '매수 추천 구간',
    };
  } else if (fib) {
    // BOS 대기 중에는 진입 구간이 아니라 '관심 구간'으로만 보여줌
    const lowIdx = fib.lowIndex;
    const zoneLow = list[lowIdx].low;
    const baseTo = Math.min(n - 1, lowIdx + 2);
    let baseTop = -Infinity;
    for (let i = lowIdx; i <= baseTo; i += 1) {
      baseTop = Math.max(baseTop, Math.max(list[i].open, list[i].close));
    }
    const zoneHigh = Math.max(
      zoneLow + Math.min(lastAtr, zoneLow * 0.03),
      Math.min(baseTop, zoneLow + Math.max(lastAtr * 2.2, (fib.high - fib.low) * 0.45)),
    );
    entry = {
      low: zoneLow,
      high: zoneHigh,
      startIndex: Math.max(0, lowIdx - 1),
      endIndex: n - 1,
      lowIndex: lowIdx,
      confirmed: false,
      label: en ? 'Watch Zone' : '관심 구간',
    };
  }

  // ── FVG(페어 밸류 갭): 최근 ANALYSIS_BARS봉 안의 미충족 갭을 최신순으로 상위 N개 ──
  const fvgs = detectFvg(list, { lookback: ANALYSIS_BARS, entry })
    .filter((f) => !f.filled)
    .slice(0, FVG_MAX_COUNT)
    .map((f) => ({
      ...f,
      pricePosition: currentPrice > f.high ? 'above' : currentPrice < f.low ? 'below' : 'inside',
    }));

  // ── 손절가 · 목표가 · 손익비 ──
  let stop = null;
  let riskReward = null;
  if (entry) {
    stop = roundPrice(entry.low - lastAtr * 0.5, currency);
    if (fib) {
      const entryMid = (entry.low + entry.high) / 2;
      const risk = entryMid - stop;
      const reward1 = fib.target1 - entryMid;
      const reward2 = fib.target2 - entryMid;
      const target1 = roundPrice(fib.target1, currency);
      const target2 = roundPrice(fib.target2, currency);
      riskReward = {
        entry: roundPrice(entryMid, currency),
        stop,
        risk: roundPrice(risk, currency),
        target1,
        target2,
        reward1: roundPrice(reward1, currency),
        reward2: roundPrice(reward2, currency),
        ratio1: risk > 0 ? reward1 / risk : null,
        ratio2: risk > 0 ? reward2 / risk : null,
        current: riskRewardAt(currentPrice, stop, target1, target2, currency),
      };
    }
  }

  return {
    currency,
    trend,
    trendLabel,
    pivots,
    atr: lastAtr,
    currentPrice,
    lastDate: list[n - 1].date,
    channel,
    bos,
    volumeCheck,
    entry,
    fib,
    stop,
    riskReward,
    bullFlag,
    fvgs,
  };
}

/** 3단계 익절(TP3)에 쓰는 피보나치 확장 비율 */
export const TP3_FIB_RATIO = 1.618;

/**
 * 현재 분석 결과로 ENTRY · SL · TP1 · TP2 · TP3 타점 계획을 만든다.
 * - ENTRY: 진입 구간(Entry Long · 관심 구간) 중간값 (= 손익비 계산 기준)
 * - SL: 손절가 (구간 저점 − ATR×0.5 버퍼)
 * - TP1 / TP2: 피보나치 1.272 / 1.414 목표
 * - TP3: 피보나치 1.618 확장 목표
 * 가격 순서(entry > sl, tp1 > entry, tp2 > tp1, tp3 > tp2)가 맞을 때만 ordered = true.
 */
export function buildTpPlan(analysis) {
  if (!analysis) return null;
  const currency = normalizeCurrency(analysis.currency);
  const rr = analysis.riskReward || null;
  const fib = analysis.fib || null;
  const entry = Number.isFinite(rr?.entry)
    ? rr.entry
    : (analysis.entry ? roundPrice((analysis.entry.low + analysis.entry.high) / 2, currency) : null);
  const sl = Number.isFinite(analysis.stop) ? analysis.stop : null;
  const tp1 = Number.isFinite(rr?.target1) ? rr.target1 : null;
  const tp2 = Number.isFinite(rr?.target2) ? rr.target2 : null;
  const tp3 = fib ? roundPrice(fib.low + TP3_FIB_RATIO * (fib.high - fib.low), currency) : null;
  if (![entry, sl, tp1, tp2, tp3].every(Number.isFinite)) return null;
  const ordered = entry > sl && tp1 > entry && tp2 > tp1 && tp3 > tp2;
  return { entry, sl, tp1, tp2, tp3, ordered };
}

/** '원'·'$' 없이 가격 숫자만 (KRW 83,500 / 69.2 · USD 195.40) */
export function formatPriceNumber(value, currency = 'KRW') {
  if (!Number.isFinite(value)) return '-';
  if (normalizeCurrency(currency) === 'USD') {
    const abs = Math.abs(value);
    const max = priceDecimals(value, 'USD');
    const min = abs >= 1 ? 2 : max;
    return Number(value).toLocaleString('en-US', { minimumFractionDigits: min, maximumFractionDigits: max });
  }
  return Number(value).toLocaleString('ko-KR', { maximumFractionDigits: priceDecimals(value) });
}

/** 달러 표시 (예: $195.40 · -$1.20 · $0.512) */
export function formatUsd(value) {
  if (!Number.isFinite(value)) return '-';
  const sign = value < 0 ? '-' : '';
  return `${sign}$${formatPriceNumber(Math.abs(value), 'USD')}`;
}

/** 통화에 맞는 가격 표시 (KRW: 195,400원 · EN KRW: ₩195,400 · USD: $195.40) */
export function formatPrice(value, currency = 'KRW', lang = 'ko') {
  if (!Number.isFinite(value)) return '-';
  if (normalizeCurrency(currency) === 'USD') return formatUsd(value);
  if (lang === 'en') return `₩${formatPriceNumber(value, 'KRW')}`;
  return `${formatPriceNumber(value, 'KRW')}원`;
}

/** 부호를 붙인 가격 (예: +1,200원 · -$1.20 · +$2.35) */
export function formatSignedPrice(value, currency = 'KRW', lang = 'ko') {
  if (!Number.isFinite(value)) return '-';
  const sign = value > 0 ? '+' : value < 0 ? '-' : '';
  return `${sign}${formatPrice(Math.abs(value), currency, lang)}`;
}

export function formatWon(value, lang = 'ko') {
  return formatPrice(value, 'KRW', lang);
}

/** 거래량 배수 표시: 소수 둘째 자리까지 반올림하고 끝의 0은 뺀다 (1.49 / 1.8 / 0.6) */
export function formatVolumeRatio(ratio) {
  if (!Number.isFinite(ratio)) return '-';
  return String(Math.round(ratio * 100) / 100);
}

/** 손익비 표시: 위험 1 대비 기대 수익 (예: 1 : 2.82) */
export function formatRatio(value) {
  if (!Number.isFinite(value)) return '-';
  return `1 : ${value.toFixed(2)}`;
}

/**
 * 차트를 처음 보는 사람도 바로 이해하는 한 줄 보는 법.
 * 저항선 = 돌파 기준선(BOS), 박스 = 매수 추천 구간(눌림목 · 돌파 후 되돌림 진입 구간)
 */
export function buildViewGuide(analysis, lang = 'ko') {
  const en = lang === 'en';
  const bos = analysis?.bos || null;
  const entry = analysis?.entry || null;
  const volumeCheck = analysis?.volumeCheck || null;
  const waiting = bos ? !bos.broken : Boolean(entry && !entry.confirmed);
  const overlapFvg = (analysis?.fvgs || []).find((f) => f.overlapsEntry);
  const fvgHighlight = overlapFvg
    ? (en
      ? ' · ✨ FVG (Fair Value Gap) overlaps the pullback zone — better spot'
      : ' · ✨ FVG(페어 밸류 갭)가 눌림목 구간과 겹침 — 더 좋은 자리')
    : '';
  if (waiting) {
    return en
      ? `💡 How to read: Waiting for a resistance breakout — after the breakout, buy when price pulls back into the pullback buy zone${fvgHighlight}`
      : `💡 보는 법: 아직 저항선 돌파 전이라 대기 중 — 저항선을 돌파한 뒤 매수 추천 구간(눌림목)으로 내려오면 매수${fvgHighlight}`;
  }
  // 돌파 완료: 거래량 조건 한 줄 (돌파 봉 거래량이 20일 평균의 1.5배 이상이어야 신호로 인정)
  let volumeNote;
  if (volumeCheck && Number.isFinite(volumeCheck.ratio)) {
    const ratioText = en
      ? `${formatVolumeRatio(volumeCheck.ratio)}x the 20-day average`
      : `20일 평균의 ${formatVolumeRatio(volumeCheck.ratio)}배`;
    volumeNote = volumeCheck.ok
      ? (en
        ? `Breakout volume ${ratioText} ✓ — volume must be at least ${BREAKOUT_VOLUME_MIN_RATIO}x the 20-day average to count as a signal`
        : `돌파 거래량 ${ratioText} ✓ — 돌파할 때 거래량이 20일 평균의 ${BREAKOUT_VOLUME_MIN_RATIO}배 이상이어야 신호로 인정`)
      : (en
        ? `⚠️ Breakout volume is only ${ratioText} — volume must be at least ${BREAKOUT_VOLUME_MIN_RATIO}x the 20-day average to count as a signal`
        : `⚠️ 돌파 거래량이 ${ratioText}로 부족 — 돌파할 때 거래량이 20일 평균의 ${BREAKOUT_VOLUME_MIN_RATIO}배 이상이어야 신호로 인정`);
  } else {
    volumeNote = en
      ? `Volume at breakout must be at least ${BREAKOUT_VOLUME_MIN_RATIO}x the 20-day average to count as a signal`
      : `돌파할 때 거래량이 20일 평균의 ${BREAKOUT_VOLUME_MIN_RATIO}배 이상이어야 신호로 인정`;
  }
  return en
    ? `💡 How to read: After breaking above resistance → buy on the pullback into the pullback buy zone · ${volumeNote}${fvgHighlight}`
    : `💡 보는 법: 저항선을 뚫고 올라간 뒤 → 매수 추천 구간(눌림목)으로 내려올 때 매수 · ${volumeNote}${fvgHighlight}`;
}

// ── Entry Long(되돌림 진입 구간) 판정 ──
export const ENTRY_ZONE_TOLERANCE = 0.01; // 박스 상·하단 ±1% 완충
export const ENTRY_MIN_RR1 = 1.5; // 1차 목표(1.272) 기준 최소 손익비

/**
 * 현재가가 구간 안(±1%)인지 판정.
 * - inEntryZone: BOS 돌파가 확인된 진입 구간 안
 * - inWatchZone: 아직 돌파 전인 관심 구간 안 (진입 신호 아님)
 * - rr1·rr2: 현재가에 샀을 때의 손익비
 * - volumeOk·volumeRatio: 돌파 봉 거래량 ÷ 직전 20봉 평균 (돌파 전이거나 정보가 없으면 null)
 * - qualifies: 진입 구간 안이고 현재가 손익비(1차 목표)가 minRr1 이상이고
 *   돌파 거래량이 부족하지 않을 것 (volumeOk !== false — 거래량 정보가 아예 없으면 통과)
 */
export function evaluateEntryLong(analysis, { tolerance = ENTRY_ZONE_TOLERANCE, minRr1 = ENTRY_MIN_RR1 } = {}) {
  const entry = analysis?.entry;
  const volumeCheck = analysis?.volumeCheck || null;
  const volumeOkRaw = volumeCheck ? volumeCheck.ok : analysis?.bos?.volumeOk;
  const volumeOk = volumeOkRaw === true || volumeOkRaw === false ? volumeOkRaw : null;
  const volumeRatioRaw = volumeCheck ? volumeCheck.ratio : analysis?.bos?.volumeRatio;
  const volumeRatio = Number.isFinite(volumeRatioRaw) ? volumeRatioRaw : null;
  const out = {
    hasEntry: Boolean(entry),
    inEntryZone: false,
    inWatchZone: false,
    qualifies: false,
    rr1: null,
    rr2: null,
    volumeOk,
    volumeRatio,
  };
  if (!entry) return out;
  const price = analysis.currentPrice;
  const rr = analysis.riskReward?.current || null;
  const rr1 = Number.isFinite(rr?.ratio1) ? rr.ratio1 : null;
  const rr2 = Number.isFinite(rr?.ratio2) ? rr.ratio2 : null;
  out.rr1 = rr1;
  out.rr2 = rr2;
  const inZone = rr?.state !== 'belowStop'
    && Number.isFinite(price)
    && Number.isFinite(entry.low) && Number.isFinite(entry.high)
    && price >= entry.low * (1 - tolerance)
    && price <= entry.high * (1 + tolerance);
  out.inEntryZone = Boolean(inZone && entry.confirmed);
  out.inWatchZone = Boolean(inZone && !entry.confirmed);
  out.qualifies = Boolean(out.inEntryZone && rr1 != null && rr1 >= minRr1 && volumeOk !== false);
  return out;
}
