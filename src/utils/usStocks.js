import { US_STOCKS } from '../data/usStocks';
import { toCandle } from './priceAction';

/**
 * 🇺🇸 미국주식 데이터 유틸 (S&P 500 + 나스닥 100 · 518종목)
 * - 검색 목록은 src/data/usStocks.js 정적 JSON (티커·회사명·지수)
 * - 일봉은 `/api/chart?code=AAPL` (Cloudflare Pages Function → Yahoo Finance v8 chart 일봉 2년)
 * - 가격은 모두 달러(USD) — `$195.40` 형식
 */

export const DEFAULT_US_CODE = 'AAPL';

/** 빠른 선택 칩 · 기본 검색용 대표 미국 종목 (최근 미국 스캔 눌림목 후보 VTRS·BSX 포함) */
export const FEATURED_US_STOCKS = [
  { code: 'AAPL', name: 'Apple', market: 'S&P500·나스닥100' },
  { code: 'NVDA', name: 'Nvidia', market: 'S&P500·나스닥100' },
  { code: 'MSFT', name: 'Microsoft', market: 'S&P500·나스닥100' },
  { code: 'TSLA', name: 'Tesla', market: 'S&P500·나스닥100' },
  { code: 'LLY', name: 'Eli Lilly', market: 'S&P500' },
  { code: 'AMZN', name: 'Amazon', market: 'S&P500·나스닥100' },
  { code: 'VTRS', name: 'Viatris', market: 'S&P500' },
  { code: 'BSX', name: 'Boston Scientific', market: 'S&P500' },
];

const US_BY_CODE = new Map(US_STOCKS.map(([code, name, market]) => [code, { code, name, market }]));

const US_TICKER_RE = /^[A-Z][A-Z0-9-]{0,11}$/;
const CANDLE_CACHE_TTL_MS = 5 * 60 * 1000;
const candleCache = new Map();

/** 'US:AAPL' · 'aapl' · 'brk.b' → 'AAPL' / 'BRK-B' (미국 티커가 아니면 null) */
export function normalizeUsTicker(code) {
  const s = String(code || '').trim().toUpperCase().replace(/^US:/, '').replace(/\./g, '-');
  if (/^\d+$/.test(s)) return null;
  if (s.startsWith('KRW-')) return null;
  return US_TICKER_RE.test(s) ? s : null;
}

export function isUsTicker(code) {
  return normalizeUsTicker(code) != null;
}

export function getUsStockMeta(code) {
  const ticker = normalizeUsTicker(code);
  if (!ticker) return null;
  const found = US_BY_CODE.get(ticker);
  if (found) return { ...found, currency: 'USD' };
  return { code: ticker, name: ticker, market: '미국주식', currency: 'USD' };
}

function featuredRank(code) {
  const idx = FEATURED_US_STOCKS.findIndex((s) => s.code === code);
  return idx === -1 ? 999 : idx;
}

/**
 * 티커·회사명 검색 (결과 최대 limit개)
 * - 티커: AAPL, BRK-B, BRK.B
 * - 회사명: Apple, Eli Lilly → "Lilly (Eli)" 처럼 단어 순서가 달라도 모든 단어가 들어 있으면 찾는다
 */
export function searchUsStocks(query, limit = 10) {
  const raw = String(query || '').trim();
  if (!raw) return [];
  const q = raw.toLowerCase();
  const compact = q.replace(/\s+/g, '');
  const tokens = q.split(/\s+/).filter(Boolean);
  const tickerQuery = raw.toUpperCase().replace(/\./g, '-');
  const scored = [];
  for (const [code, name, market] of US_STOCKS) {
    const lc = code.toLowerCase();
    const ln = name.toLowerCase();
    let score = -1;
    if (tickerQuery === code) score = 100;
    else if (ln === q) score = 95;
    else if (lc.startsWith(compact)) score = 85;
    else if (ln.startsWith(q)) score = 80;
    else if (tokens.length > 1 && tokens.every((t) => ln.includes(t))) score = 70;
    else if (ln.includes(q) || lc.includes(compact)) score = 55;
    if (score >= 0) scored.push({ code, name, market, score });
  }
  scored.sort((a, b) => (
    (b.score - a.score)
    || (featuredRank(a.code) - featuredRank(b.code))
    || a.code.localeCompare(b.code)
  ));
  return scored.slice(0, limit).map(({ code, name, market }) => ({ code, name, market }));
}

function normalizeUsCandles(rows) {
  return (rows || [])
    .map(toCandle)
    .filter((c) => c.high >= c.low && c.close > 0)
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

/**
 * 미국주식 일봉 조회 (Yahoo Finance 일봉 2년 · 최대 500봉 · 5분 메모리 캐시)
 * 실패 시 가짜 데이터 없이 명확한 오류를 던진다.
 */
export async function fetchUsDailyCandles(code) {
  const ticker = normalizeUsTicker(code);
  if (!ticker) throw new Error('미국 주식 티커가 올바르지 않습니다. (예: AAPL, NVDA)');

  const cached = candleCache.get(ticker);
  if (cached && Date.now() - cached.at < CANDLE_CACHE_TTL_MS) return cached.value;

  let res;
  let data = null;
  try {
    res = await fetch(`/api/chart?code=${encodeURIComponent(ticker)}`, { headers: { Accept: 'application/json' } });
    data = await res.json().catch(() => null);
  } catch {
    throw new Error('미국주식 일봉을 불러오지 못했습니다. 네트워크 연결을 확인해 주세요.');
  }

  if (res.status === 404 && data?.error === 'invalid_ticker') {
    throw new Error('미국 주식 티커를 찾지 못했습니다. 티커(예: AAPL)를 확인해 주세요.');
  }
  if (!res.ok || !data?.ok || !Array.isArray(data.candles) || data.candles.length < 2) {
    throw new Error('미국주식 일봉을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.');
  }

  const value = {
    code: ticker,
    candles: normalizeUsCandles(data.candles),
    source: data.source || 'yahoo',
    sourceLabel: 'Yahoo Finance 일봉',
    meta: data.meta || null,
  };
  candleCache.set(ticker, { at: Date.now(), value });
  return value;
}
