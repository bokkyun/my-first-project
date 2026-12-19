/**
 * Cloudflare Pages Function — 국내 주식 일봉(OHLCV) 프록시
 *
 *   GET /api/chart?code=005930
 *
 * 네이버 금융 일봉 API는 브라우저에서 CORS가 막혀 있어(응답에 Access-Control-Allow-Origin 없음),
 * 같은 출처(moneycalai.com/api/chart)로 중계합니다. 응답은 가벼운 배열 형식:
 *   { ok, code, source, candles: [[YYYYMMDD, open, high, low, close, volume], ...] }
 */

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

function corsHeaders(extra = {}) {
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
      'Cache-Control': status === 200 ? 'public, max-age=300, s-maxage=600' : 'no-store',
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

export async function onRequestGet(context) {
  const url = new URL(context.request.url);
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
        return jsonResponse({ ok: true, code, source: name, candles });
      }
      errors.push(`${name}:empty`);
    } catch (e) {
      errors.push(`${name}:${e?.message || e}`);
    }
  }
  return jsonResponse({ ok: false, code, error: 'upstream_failed', detail: errors.join(' | ') }, 502);
}
