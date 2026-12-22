/**
 * Cloudflare Pages Function — 일봉(OHLCV) 차트 프록시
 *
 *   1) 국내 주식 일봉 : GET /api/chart?code=005930
 *   2) 업비트 코인 일봉 : GET /api/chart?code=KRW-SOL  (원화 마켓 · 최대 400봉)
 *   3) 미국 주식 일봉 : GET /api/chart?code=AAPL  (또는 US:AAPL · BRK-B · Yahoo Finance v8 chart · 2년 일봉)
 *   4) 업비트 원화 마켓 목록 : GET /api/chart?list=krw  (또는 /api/crypto-markets)
 *
 * 네이버 금융·업비트 API 는 브라우저 CORS 가 막혀 있어(또는 응답 형식이 제각각이라)
 * 같은 출처(moneycalai.com/api/chart)로 중계합니다. 응답은 가벼운 배열 형식:
 *   { ok, code, source, candles: [[YYYYMMDD, open, high, low, close, volume], ...], meta }
 */

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

const UPBIT_CANDLE_URL = 'https://api.upbit.com/v1/candles/days';
const UPBIT_MARKET_URL = 'https://api.upbit.com/v1/market/all?isDetails=false';
const UPBIT_HEADERS = { 'User-Agent': UA, Accept: 'application/json' };
const CRYPTO_MARKET_RE = /^KRW-[A-Z0-9]{1,20}$/;

export function corsHeaders(extra = {}) {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    ...extra,
  };
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: corsHeaders({
      'Content-Type': 'application/json; charset=utf-8',
      // 주식·코인 모두 5분 캐시
      'Cache-Control': status === 200 ? 'public, max-age=300, s-maxage=300' : 'no-store',
    }),
  });
}

export function onRequestOptions() {
  return new Response(null, { status: 204, headers: corsHeaders() });
}

/** KST 기준 YYYYMMDD (offsetDays 만큼 이동) */
function kstYmd(offsetDays = 0) {
  const now = new Date(Date.now() + 9 * 60 * 60 * 1000 + offsetDays * 86400000);
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, '0');
  const d = String(now.getUTCDate()).padStart(2, '0');
  return `${y}${m}${d}`;
}

function toYmd(raw) {
  const s = String(raw ?? '').replace(/[^0-9]/g, '');
  return s.length === 8 ? s : null;
}

/** 1) api.finance.naver.com/siseJson.naver */
async function fetchFromSiseJson(code, startYmd, endYmd) {
  const url = `https://api.finance.naver.com/siseJson.naver?symbol=${code}&requestType=1&startTime=${startYmd}&endTime=${endYmd}&timeframe=day`;
  const res = await fetch(url, {
    headers: { 'User-Agent': UA, Referer: 'https://finance.naver.com/', Accept: 'application/json, text/plain, */*' },
    cf: { cacheTtl: 300, cacheEverything: true },
  });
  if (!res.ok) throw new Error(`siseJson ${res.status}`);
  const text = await res.text();
  const rows = [];
  const re = /\["(\d{8})",\s*([\d.]+),\s*([\d.]+),\s*([\d.]+),\s*([\d.]+),\s*(\d+)/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    rows.push([m[1], Math.round(Number(m[2]) * 100) / 100, Math.round(Number(m[3]) * 100) / 100, Math.round(Number(m[4]) * 100) / 100, Math.round(Number(m[5]) * 100) / 100, Number(m[6])]);
  }
  return rows;
}

/** 2) api.stock.naver.com/chart/domestic/item/{code}/day */
async function fetchFromStockChart(code, startYmd, endYmd) {
  const url = `https://api.stock.naver.com/chart/domestic/item/${code}/day?startDateTime=${startYmd}0000&endDateTime=${endYmd}2359`;
  const res = await fetch(url, {
    headers: { 'User-Agent': UA, Referer: 'https://m.stock.naver.com/', Accept: 'application/json' },
    cf: { cacheTtl: 300, cacheEverything: true },
  });
  if (!res.ok) throw new Error(`stockChart ${res.status}`);
  const data = await res.json();
  if (!Array.isArray(data)) return [];
  return data.map((r) => [
    toYmd(r.localDate),
    Number(r.openPrice),
    Number(r.highPrice),
    Number(r.lowPrice),
    Number(r.closePrice),
    Number(r.accumulatedTradingVolume) || 0,
  ]).filter((r) => r[0] && Number.isFinite(r[4]) && r[4] > 0);
}

/** 3) m.stock.naver.com/api/stock/{code}/price (최신순 60봉 × 페이지) */
async function fetchFromMobilePrice(code) {
  const rows = [];
  for (let page = 1; page <= 8; page += 1) {
    const url = `https://m.stock.naver.com/api/stock/${code}/price?pageSize=60&page=${page}`;
    const res = await fetch(url, {
      headers: { 'User-Agent': UA, Referer: 'https://m.stock.naver.com/', Accept: 'application/json' },
      cf: { cacheTtl: 300, cacheEverything: true },
    });
    if (!res.ok) throw new Error(`mobilePrice ${res.status}`);
    const data = await res.json();
    if (!Array.isArray(data) || data.length === 0) break;
    for (const r of data) {
      const ymd = toYmd(r.localTradedAt);
      if (!ymd) continue;
      const num = (v) => Number(String(v ?? '').replace(/[^0-9.-]/g, ''));
      rows.push([ymd, num(r.openPrice), num(r.highPrice), num(r.lowPrice), num(r.closePrice), num(r.accumulatedTradingVolume)]);
    }
    if (data.length < 60) break;
  }
  return rows;
}

function normalize(rows) {
  const byDate = new Map();
  for (const r of rows) {
    if (!Array.isArray(r) || !/^\d{8}$/.test(String(r[0]))) continue;
    const candle = [String(r[0]), Number(r[1]), Number(r[2]), Number(r[3]), Number(r[4]), Number(r[5]) || 0];
    if (!(candle[4] > 0) || !(candle[2] >= candle[3])) continue;
    byDate.set(candle[0], candle);
  }
  return [...byDate.values()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

// ── 업비트 코인 ──────────────────────────────────────────────────────────────

function normalizeCryptoCode(raw) {
  const s = String(raw ?? '').trim().toUpperCase();
  if (CRYPTO_MARKET_RE.test(s)) return s;
  if (/^[A-Z0-9]{1,20}$/.test(s)) return `KRW-${s}`;
  return null;
}

/** 업비트 숫자 → 부동소수 오차 없이 소수 8자리까지 (도지코인·페페 같은 저가 코인 대응) */
function cryptoNum(v) {
  const n = Number(v);
  return Number.isFinite(n) ? Number(n.toFixed(8)) : NaN;
}

function toYmdFromKst(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso ?? ''));
  return m ? `${m[1]}${m[2]}${m[3]}` : null;
}

/** 업비트 공개 API 호출 — 429·418 이면 잠깐 쉬었다 한 번 더 시도 */
async function fetchUpbit(url) {
  let lastRes = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, 600));
    lastRes = await fetch(url, {
      headers: UPBIT_HEADERS,
      cf: { cacheTtl: 300, cacheEverything: true },
    });
    if (lastRes.status !== 429 && lastRes.status !== 418) return lastRes;
  }
  return lastRes;
}

/**
 * 업비트 일봉 조회
 * - 한 번 호출에 최대 200봉 → to(마지막 캔들 시각, 미포함)로 이어서 총 wanted봉(최대 400)까지
 */
async function fetchUpbitCandles(market, wanted = 400) {
  const out = [];
  let to = null;
  while (out.length < wanted) {
    const count = Math.min(200, wanted - out.length);
    let url = `${UPBIT_CANDLE_URL}?market=${encodeURIComponent(market)}&count=${count}`;
    if (to) url += `&to=${encodeURIComponent(to)}`;
    const res = await fetchUpbit(url);
    if (!res.ok) {
      const err = new Error(`upbit ${res.status}`);
      err.status = res.status;
      throw err;
    }
    const data = await res.json();
    if (!Array.isArray(data) || data.length === 0) break;
    for (const c of data) {
      const ymd = toYmdFromKst(c.candle_date_time_kst) || toYmdFromKst(c.candle_date_time_utc);
      if (!ymd) continue;
      out.push([
        ymd,
        cryptoNum(c.opening_price),
        cryptoNum(c.high_price),
        cryptoNum(c.low_price),
        cryptoNum(c.trade_price),
        cryptoNum(c.candle_acc_trade_volume) || 0,
      ]);
    }
    if (data.length < count) break;
    const nextTo = data[data.length - 1].candle_date_time_utc;
    if (!nextTo || nextTo === to) break;
    to = nextTo;
  }
  return normalize(out);
}

async function handleCryptoCandles(rawCode, wantedBars) {
  const market = normalizeCryptoCode(rawCode);
  if (!market) return jsonResponse({ ok: false, code: rawCode, error: 'invalid_code' }, 400);
  const wanted = Math.min(Math.max(Number(wantedBars) || 400, 60), 400);
  try {
    const candles = await fetchUpbitCandles(market, wanted);
    if (candles.length < 2) {
      return jsonResponse({ ok: false, code: market, error: 'upstream_empty' }, 502);
    }
    return jsonResponse({
      ok: true,
      code: market,
      source: 'upbit',
      candles,
      meta: {
        code: market,
        market,
        ticker: market.slice(4),
        exchange: 'upbit',
        currency: 'KRW',
        quote: 'KRW',
        bars: candles.length,
      },
    });
  } catch (e) {
    const status = e?.status;
    if (status === 400 || status === 404) {
      return jsonResponse({ ok: false, code: market, error: 'invalid_market' }, 400);
    }
    return jsonResponse({ ok: false, code: market, error: 'upstream_failed', detail: e?.message || String(e) }, 502);
  }
}

// ── 🇺🇸 미국주식 (Yahoo Finance v8 chart) ─────────────────────────────────────

const US_TICKER_RE = /^[A-Z][A-Z0-9-]{0,11}$/;

/** 'US:AAPL' · 'aapl' · 'brk.b' → 'AAPL' / 'BRK-B' (미국 티커가 아니면 null) */
function normalizeUsTicker(raw) {
  let s = String(raw ?? '').trim().toUpperCase();
  if (s.startsWith('US:')) s = s.slice(3);
  s = s.replace(/\./g, '-').replace(/[^A-Z0-9-]/g, '');
  return US_TICKER_RE.test(s) ? s : null;
}

/** epoch 초 + 거래소 오프셋 → 거래소 현지 날짜 YYYYMMDD */
function ymdFromEpochSec(sec, offsetSec = 0) {
  const n = Number(sec);
  if (!Number.isFinite(n)) return null;
  const d = new Date((n + offsetSec) * 1000);
  if (Number.isNaN(d.getTime())) return null;
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  return `${y}${m}${dd}`;
}

/** 달러 가격은 소수 4자리까지 보존 (저가주 대응 · 표시는 프론트에서 소수 2자리) */
function usdNum(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return NaN;
  return Math.round(n * 10000) / 10000;
}

/** Yahoo Finance v8 chart 일봉 (query1 → query2 순서로 시도) */
async function fetchYahooUsChart(ticker) {
  const hosts = ['query1.finance.yahoo.com', 'query2.finance.yahoo.com'];
  let lastErr = null;
  for (const host of hosts) {
    const url = `https://${host}/v8/finance/chart/${encodeURIComponent(ticker)}?interval=1d&range=2y&includePrePost=false&events=div%2Csplit`;
    try {
      const res = await fetch(url, {
        headers: {
          'User-Agent': UA,
          Accept: 'application/json, text/plain, */*',
          'Accept-Language': 'en-US,en;q=0.9',
        },
        cf: { cacheTtl: 300, cacheEverything: true },
      });
      if (res.status === 404) {
        const err = new Error('not_found');
        err.notFound = true;
        throw err;
      }
      if (!res.ok) throw new Error(`yahoo ${res.status}`);
      const data = await res.json();
      const result = data?.chart?.result?.[0];
      if (!result) {
        const code = data?.chart?.error?.code;
        if (code === 'Not Found') {
          const err = new Error('not_found');
          err.notFound = true;
          throw err;
        }
        throw new Error(`yahoo ${code || 'empty'}`);
      }
      const ts = Array.isArray(result.timestamp) ? result.timestamp : [];
      const q = result.indicators?.quote?.[0] || {};
      const offset = Number(result.meta?.gmtoffset) || 0;
      const rows = [];
      for (let i = 0; i < ts.length; i += 1) {
        const o = usdNum(q.open?.[i]);
        const h = usdNum(q.high?.[i]);
        const l = usdNum(q.low?.[i]);
        const c = usdNum(q.close?.[i]);
        const v = Number(q.volume?.[i]) || 0;
        const ymd = ymdFromEpochSec(ts[i], offset);
        if (!ymd || !(c > 0) || !(h >= l) || ![o, h, l].every(Number.isFinite)) continue;
        rows.push([ymd, o, h, l, c, v]);
      }
      if (rows.length === 0) throw new Error('yahoo empty candles');
      return {
        candles: normalize(rows),
        meta: {
          name: String(result.meta?.longName || result.meta?.shortName || ticker),
          currency: 'USD',
          exchangeName: String(result.meta?.fullExchangeName || result.meta?.exchangeName || 'US'),
          timezone: String(result.meta?.exchangeTimezoneName || 'America/New_York'),
        },
      };
    } catch (e) {
      if (e?.notFound) throw e;
      lastErr = e;
    }
  }
  throw lastErr || new Error('yahoo_failed');
}

async function handleUsCandles(rawCode) {
  const ticker = normalizeUsTicker(rawCode);
  if (!ticker) return jsonResponse({ ok: false, code: rawCode, error: 'invalid_code' }, 400);
  try {
    const { candles, meta } = await fetchYahooUsChart(ticker);
    if (candles.length < 2) {
      return jsonResponse({ ok: false, code: ticker, error: 'upstream_empty' }, 502);
    }
    return jsonResponse({
      ok: true,
      code: ticker,
      source: 'yahoo',
      candles,
      meta: {
        code: ticker,
        ticker,
        exchange: 'us',
        bars: candles.length,
        ...meta,
      },
    });
  } catch (e) {
    if (e?.notFound) return jsonResponse({ ok: false, code: ticker, error: 'invalid_ticker' }, 404);
    return jsonResponse({ ok: false, code: ticker, error: 'upstream_failed', detail: e?.message || String(e) }, 502);
  }
}

/** 업비트 원화(KRW) 마켓 전체 목록 */
export async function handleCryptoMarkets() {
  try {
    const res = await fetchUpbit(UPBIT_MARKET_URL);
    if (!res.ok) throw new Error(`upbit markets ${res.status}`);
    const data = await res.json();
    const markets = (Array.isArray(data) ? data : [])
      .filter((m) => typeof m?.market === 'string' && m.market.startsWith('KRW-'))
      .map((m) => ({
        market: m.market,
        ticker: m.market.slice(4),
        koreanName: String(m.korean_name || m.market.slice(4)),
        englishName: String(m.english_name || ''),
      }))
      .sort((a, b) => a.koreanName.localeCompare(b.koreanName, 'ko'));
    return jsonResponse({
      ok: true,
      count: markets.length,
      markets,
      meta: { exchange: 'upbit', quote: 'KRW' },
    });
  } catch (e) {
    return jsonResponse({ ok: false, error: 'upstream_failed', detail: e?.message || String(e) }, 502);
  }
}

export async function onRequestGet(context) {
  const url = new URL(context.request.url);

  // 업비트 원화 마켓 목록: /api/chart?list=krw
  const listParam = String(url.searchParams.get('list') || url.searchParams.get('markets') || '').toLowerCase();
  if (listParam === 'krw' || listParam === 'crypto' || listParam === 'coins') {
    return handleCryptoMarkets();
  }

  // 업비트 코인 일봉: code=KRW-SOL (또는 market=KRW-SOL)
  const rawCode = String(url.searchParams.get('code') || url.searchParams.get('market') || '').trim();
  const bars = url.searchParams.get('bars') || url.searchParams.get('count');
  if (/^KRW-/i.test(rawCode)) {
    return handleCryptoCandles(rawCode, bars);
  }

  // 🇺🇸 미국주식 일봉: 영문 티커(AAPL, BRK-B, US:AAPL)
  if (!/^\d{6}$/.test(rawCode) && normalizeUsTicker(rawCode)) {
    return handleUsCandles(rawCode);
  }

  const code = String(url.searchParams.get('code') || '').replace(/[^0-9]/g, '').slice(0, 6);
  if (!/^\d{6}$/.test(code)) {
    return jsonResponse({ ok: false, error: 'invalid_code' }, 400);
  }
  const days = Math.min(Math.max(Number(url.searchParams.get('days')) || 720, 120), 1500);
  const endYmd = kstYmd(1);
  const startYmd = kstYmd(-days);

  const sources = [
    ['naver-sise', () => fetchFromSiseJson(code, startYmd, endYmd)],
    ['naver-chart', () => fetchFromStockChart(code, startYmd, endYmd)],
    ['naver-mobile', () => fetchFromMobilePrice(code)],
  ];
  const errors = [];
  for (const [name, run] of sources) {
    try {
      const candles = normalize(await run());
      if (candles.length >= 2) {
        return jsonResponse({
          ok: true,
          code,
          source: name,
          candles,
          meta: { code, exchange: 'krx', currency: 'KRW', bars: candles.length },
        });
      }
      errors.push(`${name}:empty`);
    } catch (e) {
      errors.push(`${name}:${e?.message || e}`);
    }
  }
  return jsonResponse({ ok: false, code, error: 'upstream_failed', detail: errors.join(' | ') }, 502);
}
