import { toCandle } from './priceAction';

/**
 * 업비트 원화(KRW) 마켓 코인 데이터 유틸
 * - 대표 코인(FEATURED_COINS)은 API 를 못 불러와도 바로 검색·선택할 수 있게 내장
 * - 전체 원화 마켓 목록은 `/api/crypto-markets` (업비트 market/all KRW 필터) 에서 불러온다
 * - 일봉은 `/api/chart?code=KRW-SOL` (Cloudflare Pages Function → 업비트 일봉 최대 400봉, 5분 캐시)
 */

export const DEFAULT_CRYPTO_CODE = 'KRW-BTC';

/** 검색창 빠른 선택 칩 · 기본 검색용 대표 코인 (업비트 KRW 마켓) */
export const FEATURED_COINS = [
  { code: 'KRW-BTC', ticker: 'BTC', name: '비트코인', englishName: 'Bitcoin', upbitName: '비트코인', market: '업비트' },
  { code: 'KRW-ETH', ticker: 'ETH', name: '이더리움', englishName: 'Ethereum', upbitName: '이더리움', market: '업비트' },
  { code: 'KRW-SOL', ticker: 'SOL', name: '솔라나', englishName: 'Solana', upbitName: '솔라나', market: '업비트' },
  { code: 'KRW-XRP', ticker: 'XRP', name: '리플', englishName: 'XRP', upbitName: '엑스알피(리플)', market: '업비트' },
  { code: 'KRW-DOGE', ticker: 'DOGE', name: '도지코인', englishName: 'Dogecoin', upbitName: '도지코인', market: '업비트' },
  { code: 'KRW-SUI', ticker: 'SUI', name: '수이', englishName: 'Sui', upbitName: '수이', market: '업비트' },
  { code: 'KRW-ADA', ticker: 'ADA', name: '에이다', englishName: 'Ada', upbitName: '에이다', market: '업비트' },
  { code: 'KRW-LINK', ticker: 'LINK', name: '체인링크', englishName: 'Chainlink', upbitName: '체인링크', market: '업비트' },
];

const CRYPTO_CODE_RE = /^KRW-[A-Z0-9]{1,20}$/;
const CANDLE_CACHE_TTL_MS = 5 * 60 * 1000;
const MARKETS_CACHE_TTL_MS = 30 * 60 * 1000;

const candleCache = new Map();
let marketsCache = { at: 0, list: null };
let marketsInflight = null;

/** 'KRW-SOL' 형태의 업비트 마켓 코드인지 */
export function isCryptoCode(code) {
  return CRYPTO_CODE_RE.test(String(code || '').trim().toUpperCase());
}

/** 'KRW-SOL' · 'sol' · 'KRW-sol' → 'KRW-SOL' */
export function normalizeCryptoCode(code) {
  const s = String(code || '').trim().toUpperCase();
  if (CRYPTO_CODE_RE.test(s)) return s;
  if (/^[A-Z0-9]{1,20}$/.test(s)) return `KRW-${s}`;
  return null;
}

function featuredRank(code) {
  const idx = FEATURED_COINS.findIndex((c) => c.code === code);
  return idx === -1 ? 999 : idx;
}

function mergeWithFeatured(apiList) {
  const byCode = new Map();
  for (const f of FEATURED_COINS) byCode.set(f.code, { ...f });
  for (const m of apiList || []) {
    const market = String(m?.market || m?.code || '').trim().toUpperCase();
    if (!CRYPTO_CODE_RE.test(market)) continue;
    const ticker = market.slice(4);
    const base = byCode.get(market);
    byCode.set(market, {
      code: market,
      ticker,
      // 대표 코인은 화면에 익숙한 한글 이름(예: 리플) 유지, 업비트 공식 이름은 upbitName 으로 검색에 함께 사용
      name: base?.name || String(m.koreanName || m.name || ticker),
      upbitName: String(m.koreanName || base?.upbitName || ''),
      englishName: String(m.englishName || base?.englishName || ''),
      market: '업비트',
    });
  }
  return [...byCode.values()];
}

/** 마켓 코드로 코인 메타 조회 (목록을 아직 못 불러왔으면 대표 코인 + 티커 이름으로 대체) */
export function getCryptoMeta(code, list = null) {
  const market = normalizeCryptoCode(code);
  if (!market) return null;
  const pool = list && list.length > 0 ? list : FEATURED_COINS;
  const found = pool.find((c) => c.code === market);
  if (found) return { ...found };
  const ticker = market.slice(4);
  return {
    code: market,
    ticker,
    name: ticker,
    upbitName: '',
    englishName: ticker,
    market: '업비트',
  };
}

/** 업비트 원화 마켓 전체 목록 (실패 시 null — 호출한 쪽에서 대표 코인으로 폴백) */
export async function fetchCryptoMarkets() {
  if (marketsCache.list && Date.now() - marketsCache.at < MARKETS_CACHE_TTL_MS) {
    return marketsCache.list;
  }
  if (!marketsInflight) {
    marketsInflight = fetch('/api/crypto-markets', { headers: { Accept: 'application/json' } })
      .then(async (res) => {
        const data = await res.json().catch(() => null);
        if (!res.ok || !data?.ok || !Array.isArray(data.markets)) {
          throw new Error(data?.error || `crypto_markets_http_${res.status}`);
        }
        const list = mergeWithFeatured(data.markets);
        marketsCache = { at: Date.now(), list };
        return list;
      })
      .finally(() => {
        marketsInflight = null;
      });
  }
  return marketsInflight;
}

/** 코인명·영문명·티커·마켓코드 검색 (결과 최대 limit개) */
export function searchCryptoMarkets(query, limit = 10, list = null) {
  const raw = String(query || '').trim();
  if (!raw) return [];
  const q = raw.toLowerCase();
  const upper = raw.toUpperCase().replace(/\s+/g, '');
  const pool = list && list.length > 0 ? list : FEATURED_COINS;
  const scored = [];
  for (const c of pool) {
    const code = String(c.code || '').toLowerCase();
    const ticker = String(c.ticker || '').toLowerCase();
    const name = String(c.name || '').toLowerCase();
    const upName = String(c.upbitName || '').toLowerCase();
    const en = String(c.englishName || '').toLowerCase();
    let score = -1;
    if (
      upper === String(c.code || '').toUpperCase()
      || upper === ticker.toUpperCase()
      || upper === `KRW${ticker.toUpperCase()}`
      || q === name
      || q === ticker
      || q === en
    ) {
      score = 100;
    } else if (
      code.startsWith(`krw-${q}`)
      || ticker.startsWith(q)
      || name.startsWith(q)
      || en.startsWith(q)
    ) {
      score = 80;
    } else if (
      name.includes(q)
      || upName.includes(q)
      || ticker.includes(q)
      || en.includes(q)
    ) {
      score = 55;
    }
    if (score >= 0) scored.push({ coin: c, score });
  }
  scored.sort((a, b) => (
    (b.score - a.score)
    || (featuredRank(a.coin.code) - featuredRank(b.coin.code))
    || a.coin.name.localeCompare(b.coin.name, 'ko')
  ));
  return scored.slice(0, limit).map(({ coin }) => ({ ...coin }));
}

function normalizeCryptoCandles(rows) {
  return (rows || [])
    .map(toCandle)
    .filter((c) => c.high >= c.low && c.close > 0)
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

/**
 * 업비트 코인 일봉 조회 (최대 400봉 · 5분 메모리 캐시)
 * 실패 시 내장 샘플 없이 명확한 오류를 던진다.
 */
export async function fetchCryptoDailyCandles(code) {
  const market = normalizeCryptoCode(code);
  if (!market) throw new Error('코인 마켓 코드가 올바르지 않습니다. (예: KRW-SOL)');

  const cached = candleCache.get(market);
  if (cached && Date.now() - cached.at < CANDLE_CACHE_TTL_MS) return cached.value;

  let res;
  let data = null;
  try {
    res = await fetch(`/api/chart?code=${encodeURIComponent(market)}`, { headers: { Accept: 'application/json' } });
    data = await res.json().catch(() => null);
  } catch {
    throw new Error('업비트 코인 일봉을 불러오지 못했습니다. 네트워크 연결을 확인해 주세요.');
  }

  if (res.status === 400 && data?.error === 'invalid_market') {
    throw new Error('업비트 원화(KRW) 마켓에 없는 코인입니다.');
  }
  if (!res.ok || !data?.ok || !Array.isArray(data.candles) || data.candles.length < 2) {
    throw new Error('업비트 코인 일봉을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.');
  }

  const value = {
    code: market,
    candles: normalizeCryptoCandles(data.candles),
    source: 'upbit',
    sourceLabel: '업비트 일봉',
    meta: data.meta || null,
  };
  candleCache.set(market, { at: Date.now(), value });
  return value;
}
