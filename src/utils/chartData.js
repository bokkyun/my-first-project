import { KR_STOCKS } from '../data/krStocks';
import { KR_STOCK_ENGLISH_LIST, KR_STOCK_ENGLISH_NAMES, getKrEnglishName } from '../data/krStockEnglishNames';
import { SAMPLE_CANDLES } from '../data/sampleCandles';
import { supabase } from '../lib/supabase';
import { toCandle } from './priceAction';
import { fetchCryptoDailyCandles, isCryptoCode } from './cryptoData';
import { fetchUsDailyCandles, isUsTicker } from './usStocks';

export const DEFAULT_STOCK_CODE = '017960';

export const FEATURED_STOCKS = [
  { code: '163280', name: '에어레인', market: 'KOSDAQ' },
  { code: '017960', name: '한국카본', market: 'KOSPI' },
  { code: '271560', name: '오리온', market: 'KOSPI' },
  { code: '005930', name: '삼성전자', market: 'KOSPI' },
  { code: '000660', name: 'SK하이닉스', market: 'KOSPI' },
];

const KR_MARKETS = ['KOSPI', 'KOSDAQ'];

export function getStockMeta(code) {
  const clean = String(code || '').replace(/[^0-9]/g, '').slice(0, 6);
  const englishName = getKrEnglishName(clean) || undefined;
  const featured = FEATURED_STOCKS.find((s) => s.code === clean);
  if (featured) return { ...featured, englishName };
  const found = KR_STOCKS.find((s) => s[0] === clean);
  if (found) return { code: found[0], name: found[1], market: found[2], englishName };
  const sample = SAMPLE_CANDLES[clean];
  if (sample) return { code: clean, name: sample.name, market: '' };
  return { code: clean, name: clean, market: '' };
}

const EN_RANK = new Map(KR_STOCK_ENGLISH_LIST.map(([code], i) => [code, i]));

/**
 * 미국에 상장된 한국 기업 ADR 티커 → 서울(KRX) 종목코드.
 * 미국 거래소 상장 한국 ADR 목록(2026-12-23 기준) 확인. SK하이닉스 ADR(SKHY)은 2026-07-10 나스닥 상장.
 */
export const KR_ADR_TICKERS = {
  SKHY: '000660',
  KB: '105560',
  SHG: '055550',
  WF: '316140',
  PKX: '005490',
  KEP: '015760',
  KT: '030200',
  SKM: '017670',
  LPL: '034220',
};
const ADR_BY_CODE = new Map(Object.entries(KR_ADR_TICKERS).map(([ticker, code]) => [code, ticker]));

/** '005930.KS' · '005930.KQ' · 'KRX:005930' · 'A005930' → '005930' (형식이 아니면 '') */
export function normalizeKrCodeQuery(query) {
  const m = String(query || '').trim().match(/^(?:KRX:|KS:|KQ:|KOSPI:|KOSDAQ:|A)?(\d{6})(?:\.(?:KS|KQ))?$/i);
  return m ? m[1] : '';
}

/** 미국 ADR 티커(예: SKHY)로 서울 종목 찾기. 맞는 티커가 없으면 빈 배열 */
export function searchKrByAdrTicker(query) {
  const code = KR_ADR_TICKERS[String(query || '').trim().toUpperCase().replace(/^US:/, '')];
  if (!code) return [];
  const meta = getStockMeta(code);
  return meta.code ? [{ ...meta, adr: ADR_BY_CODE.get(code) }] : [];
}

/** 종목명·종목코드 검색 (결과 최대 limit개) */
export function searchKrStocks(query, limit = 10) {
  const raw = String(query || '').trim();
  if (!raw) return [];
  // 005930.KS · KRX:005930 같은 형식은 6자리 코드로, SKHY 같은 미국 ADR 티커는 서울 종목으로 연결
  const q = normalizeKrCodeQuery(raw) || raw;
  const adrCode = KR_ADR_TICKERS[raw.toUpperCase().replace(/^US:/, '')] || '';
  const lower = q.toLowerCase();
  const isDigits = /^\d+$/.test(q);
  const scored = [];
  for (const [code, name, market] of KR_STOCKS) {
    let score = -1;
    if (isDigits) {
      if (code === q) score = 100;
      else if (code.startsWith(q)) score = 80;
    } else {
      const en = (KR_STOCK_ENGLISH_NAMES[code] || '').toLowerCase();
      if (name === q) score = 100;
      else if (en && en === lower) score = 95;
      else if (name.toLowerCase().startsWith(lower)) score = 75;
      else if (en && en.startsWith(lower)) score = 70;
      else if (name.toLowerCase().includes(lower)) score = 55;
      else if (en && en.includes(lower)) score = 50;
    }
    if (adrCode && code === adrCode) score = Math.max(score, 98);
    if (score >= 0) scored.push({ code, name, market, score });
  }
  // 점수가 같으면 영문 이름 목록 순서(대형주 먼저)를 따른다. 예: samsung → 삼성전자가 맨 위
  const rank = (code) => (EN_RANK.has(code) ? EN_RANK.get(code) : Infinity);
  scored.sort((a, b) => (b.score - a.score) || (rank(a.code) - rank(b.code)) || a.name.localeCompare(b.name, 'ko'));
  return scored.slice(0, limit).map(({ code, name, market }) => ({
    code, name, market, englishName: KR_STOCK_ENGLISH_NAMES[code] || undefined, adr: ADR_BY_CODE.get(code),
  }));
}

const candleCache = new Map();
const CACHE_TTL_MS = 5 * 60 * 1000;

function normalizeApiCandles(rows) {
  return (rows || [])
    .map(toCandle)
    .filter((c) => c.high >= c.low && c.close > 0)
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

/**
 * 국내 주식 일봉 조회
 * 1) same-origin Cloudflare Pages Function `/api/chart` (네이버 금융 프록시)
 * 2) 실패 시 대표 종목 내장 데이터(비상용)로 폴백
 */
export async function fetchDailyCandles(code) {
  const cleanCode = String(code || '').replace(/[^0-9]/g, '').slice(0, 6);
  if (!/^\d{6}$/.test(cleanCode)) throw new Error('종목코드는 숫자 6자리입니다.');

  const cached = candleCache.get(cleanCode);
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.value;

  let apiError = null;
  try {
    const res = await fetch(`/api/chart?code=${cleanCode}`, { headers: { Accept: 'application/json' } });
    const data = await res.json().catch(() => null);
    if (res.ok && data?.ok && Array.isArray(data.candles) && data.candles.length >= 2) {
      const value = {
        code: cleanCode,
        candles: normalizeApiCandles(data.candles),
        source: 'naver',
        sourceLabel: '네이버 금융 일봉',
      };
      candleCache.set(cleanCode, { at: Date.now(), value });
      return value;
    }
    apiError = data?.error ? `api:${data.error}` : `api:http_${res.status}`;
  } catch (e) {
    apiError = e?.message || String(e);
  }

  const sample = SAMPLE_CANDLES[cleanCode];
  if (sample?.candles?.length) {
    const value = {
      code: cleanCode,
      candles: normalizeApiCandles(sample.candles),
      source: 'sample',
      sourceLabel: '내장 일봉 데이터(최근)',
      fallbackReason: apiError,
    };
    return value;
  }

  throw new Error('차트 데이터를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.');
}

/**
 * 차트용 일봉 조회 (주식·코인 공용)
 * - 'KRW-SOL' 같은 업비트 원화 마켓 코드 → 업비트 일봉
 * - 영문 티커(AAPL, BRK-B, US:AAPL) → 미국 주식 일봉(Yahoo Finance)
 * - 6자리 숫자 코드 → 국내 주식 일봉(네이버 금융)
 */
export async function fetchChartCandles(code) {
  if (isCryptoCode(code)) return fetchCryptoDailyCandles(code);
  if (isUsTicker(code)) return fetchUsDailyCandles(code);
  return fetchDailyCandles(code);
}

function isSpacName(name) {
  const n = String(name || '');
  return n.includes('스팩') || n.toUpperCase().includes('SPAC');
}

/**
 * 최근 거래일(오늘 신호가 없으면 직전 거래일)의 KIS 매수 시그널 상위 종목
 */
export async function fetchLatestSignalStocks(limit = 8) {
  const { data: dateRows, error: dateError } = await supabase
    .from('signals')
    .select('date')
    .order('date', { ascending: false })
    .limit(1);
  if (dateError) throw dateError;
  const latestDate = dateRows?.[0]?.date;
  if (!latestDate) return { date: null, stocks: [] };

  const all = [];
  const pageSize = 1000;
  for (let from = 0; from < 6000; from += pageSize) {
    const { data, error } = await supabase
      .from('signals')
      .select('date, code, name, market, signal_type')
      .eq('date', latestDate)
      .order('code', { ascending: true })
      .range(from, from + pageSize - 1);
    if (error) throw error;
    const chunk = data || [];
    all.push(...chunk);
    if (chunk.length < pageSize) break;
  }

  const byStock = new Map();
  for (const row of all) {
    if (!KR_MARKETS.includes(String(row.market || '').trim())) continue;
    if (isSpacName(row.name)) continue;
    const code = String(row.code || '').trim();
    if (!code) continue;
    if (!byStock.has(code)) {
      byStock.set(code, { code, name: String(row.name || code).trim(), market: row.market, types: new Set() });
    }
    byStock.get(code).types.add(row.signal_type);
  }

  const stocks = [...byStock.values()]
    .map((s) => ({ code: s.code, name: s.name, market: s.market, signalCount: s.types.size }))
    .filter((s) => s.signalCount >= 3)
    .sort((a, b) => (b.signalCount - a.signalCount) || a.name.localeCompare(b.name, 'ko'))
    .slice(0, limit);

  return { date: latestDate, stocks };
}
