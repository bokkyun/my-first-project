/**
 * Cloudflare Pages Function — 미국 기업 실적발표 일정(US Earnings Calendar)
 *
 *   GET /api/us-earnings?month=YYYY-MM
 *
 * 1순위: Nasdaq Earnings Calendar API (https://api.nasdaq.com/api/calendar/earnings?date=YYYY-MM-DD)
 *        — 날짜별 실적발표 기업(발표 시점 BMO/AMC·EPS 컨센서스·회계분기·시가총액)을 제공하는 공개 JSON.
 * 2순위(폴백): Alpha Vantage EARNINGS_CALENDAR (3개월 전망 CSV).
 *
 * 노출 범위: S&P500·나스닥100 518종목(usStocks.js와 동일 목록) + 시가총액 $100B 이상 기업.
 * 응답은 하루 6시간·월 단위 6시간 캐시합니다.
 */

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const NASDAQ_EARNINGS_URL = 'https://api.nasdaq.com/api/calendar/earnings';
const ALPHA_VANTAGE_URL = 'https://www.alphavantage.co/query?function=EARNINGS_CALENDAR&horizon=3month&apikey=demo';
const BIG_CAP_USD = 100e9;

/** S&P 500 + Nasdaq 100 (2026-12-23 기준, src/data/usStocks.js 와 동일) */
const US_INDEX_UNIVERSE = new Set([
  'A', 'AAPL', 'ABBV', 'ABNB', 'ABT', 'ACGL', 'ACN', 'ADBE', 'ADI', 'ADM', 'ADP', 'ADSK', 'AEE', 'AEP', 'AFL', 'AIG',
  'AIZ', 'AJG', 'AKAM', 'ALAB', 'ALB', 'ALGN', 'ALL', 'ALLE', 'AMAT', 'AMCR', 'AMD', 'AME', 'AMGN', 'AMP', 'AMT', 'AMZN',
  'ANET', 'ANT', 'AON', 'AOS', 'APA', 'APD', 'APH', 'APO', 'APP', 'APTV', 'ARE', 'ARES', 'ARM', 'ASML', 'ATO', 'AVGO',
  'AVY', 'AWK', 'AXON', 'AXP', 'AZO', 'BA', 'BAC', 'BALL', 'BAX', 'BBY', 'BDX', 'BE', 'BEN', 'BF-B', 'BG', 'BIIB',
  'BKNG', 'BKR', 'BLK', 'BMY', 'BNY', 'BR', 'BRK-B', 'BRO', 'BSX', 'BX', 'BXP', 'C', 'CAH', 'CARR', 'CASY', 'CAT',
  'CB', 'CBOE', 'CBRE', 'CCEP', 'CCI', 'CCL', 'CDNS', 'CDW', 'CEG', 'CF', 'CFG', 'CHD', 'CHRW', 'CHTR', 'CI', 'CIEN',
  'CINF', 'CL', 'CLX', 'CMCSA', 'CME', 'CMG', 'CMI', 'CMS', 'CNC', 'CNP', 'COF', 'COHR', 'COIN', 'COO', 'COP', 'COR',
  'COST', 'CPAY', 'CPRT', 'CPT', 'CRH', 'CRL', 'CRM', 'CRWD', 'CSCO', 'CSGP', 'CSX', 'CTAS', 'CTSH', 'CVNA', 'CVS', 'CVX',
  'D', 'DAL', 'DASH', 'DD', 'DDOG', 'DE', 'DECK', 'DELL', 'DG', 'DGX', 'DHI', 'DHR', 'DIS', 'DLR', 'DLTR', 'DOC',
  'DOV', 'DOW', 'DPZ', 'DRI', 'DTE', 'DUK', 'DVA', 'DVN', 'DXCM', 'EBAY', 'ECHO', 'ECL', 'ED', 'EFX', 'EG', 'EIX',
  'EL', 'ELV', 'EME', 'EMR', 'EOG', 'EQIX', 'EQT', 'ERIE', 'ES', 'ESS', 'ETN', 'ETR', 'EVRG', 'EW', 'EXC', 'EXE',
  'EXPD', 'EXPE', 'EXR', 'F', 'FANG', 'FAST', 'FCX', 'FDS', 'FDX', 'FDXF', 'FE', 'FER', 'FERG', 'FFIV', 'FICO', 'FIS',
  'FISV', 'FITB', 'FIX', 'FLEX', 'FOX', 'FOXA', 'FRT', 'FSLR', 'FTNT', 'FTV', 'GD', 'GDDY', 'GE', 'GEHC', 'GEN', 'GEV',
  'GILD', 'GIS', 'GL', 'GLW', 'GM', 'GNRC', 'GOOG', 'GOOGL', 'GPC', 'GPN', 'GRMN', 'GS', 'GWW', 'HAL', 'HAS', 'HBAN',
  'HCA', 'HD', 'HIG', 'HII', 'HLT', 'HON', 'HONA', 'HOOD', 'HPE', 'HPQ', 'HRL', 'HSIC', 'HST', 'HSY', 'HUBB', 'HUM',
  'HWM', 'IBKR', 'IBM', 'ICE', 'IDXX', 'IEX', 'IFF', 'ILMN', 'INCY', 'INTC', 'INTU', 'INVH', 'IP', 'IQV', 'IR', 'IRM',
  'ISRG', 'IT', 'ITW', 'IVZ', 'J', 'JBHT', 'JBL', 'JCI', 'JKHY', 'JNJ', 'JPM', 'KDP', 'KEY', 'KEYS', 'KHC', 'KIM',
  'KKR', 'KLAC', 'KMB', 'KMI', 'KO', 'KR', 'L', 'LDOS', 'LEN', 'LH', 'LHX', 'LII', 'LIN', 'LITE', 'LLY', 'LMT',
  'LNT', 'LOW', 'LRCX', 'LULU', 'LUV', 'LVS', 'LYB', 'LYV', 'MA', 'MAA', 'MAR', 'MAS', 'MCD', 'MCHP', 'MCK', 'MCO',
  'MDLN', 'MDLZ', 'MDT', 'MELI', 'MET', 'META', 'MGM', 'MKC', 'MLM', 'MMM', 'MNST', 'MO', 'MOS', 'MPC', 'MPWR', 'MRK',
  'MRNA', 'MRSH', 'MRVL', 'MS', 'MSCI', 'MSFT', 'MSI', 'MSTR', 'MTB', 'MTD', 'MU', 'NBIS', 'NCLH', 'NDAQ', 'NDSN', 'NEE',
  'NEM', 'NFLX', 'NI', 'NKE', 'NOC', 'NOW', 'NRG', 'NSC', 'NTAP', 'NTRS', 'NUE', 'NVDA', 'NVR', 'NWS', 'NWSA', 'NXPI',
  'O', 'ODFL', 'OKE', 'OKTA', 'OMC', 'ON', 'ORCL', 'ORLY', 'OTIS', 'OXY', 'P', 'PANW', 'PAYX', 'PCAR', 'PCG', 'PDD',
  'PEG', 'PEP', 'PFE', 'PFG', 'PG', 'PGR', 'PH', 'PHM', 'PKG', 'PLD', 'PLTR', 'PM', 'PNC', 'PNR', 'PNW', 'PODD',
  'PPG', 'PPL', 'PRU', 'PSA', 'PSX', 'PTC', 'PWR', 'PYPL', 'Q', 'QCOM', 'RCL', 'RDDT', 'REG', 'REGN', 'RF', 'RJF',
  'RKLB', 'RKT', 'RL', 'RMD', 'ROK', 'ROL', 'ROP', 'ROST', 'RSG', 'RTX', 'RVTY', 'SBAC', 'SBUX', 'SCHW', 'SHOP', 'SHW',
  'SJM', 'SKYD', 'SLB', 'SMCI', 'SN', 'SNA', 'SNDK', 'SNPS', 'SO', 'SOLV', 'SPCX', 'SPG', 'SPGI', 'SRE', 'STE', 'STLD',
  'STT', 'STX', 'STZ', 'SW', 'SWK', 'SWKS', 'SYF', 'SYK', 'SYY', 'T', 'TDG', 'TDY', 'TEL', 'TER', 'TFC', 'TGT',
  'TJX', 'TKO', 'TMO', 'TMUS', 'TPL', 'TPR', 'TRGP', 'TRI', 'TRMB', 'TROW', 'TRV', 'TSCO', 'TSLA', 'TSN', 'TT', 'TTWO',
  'TWLO', 'TXN', 'TXT', 'TYL', 'UAL', 'UBER', 'UDR', 'UHS', 'ULTA', 'UNH', 'UNP', 'UPS', 'URI', 'USB', 'V', 'VEEV',
  'VICI', 'VLO', 'VLTO', 'VMC', 'VMRK', 'VRSK', 'VRSN', 'VRT', 'VRTX', 'VST', 'VTR', 'VTRS', 'VYLR', 'VZ', 'WAB', 'WAT',
  'WDAY', 'WDC', 'WEC', 'WELL', 'WFC', 'WM', 'WMB', 'WMT', 'WRB', 'WSM', 'WST', 'WTW', 'WY', 'WYNN', 'XEL', 'XOM',
  'XYL', 'XYZ', 'YUM', 'ZBH', 'ZBRA', 'ZTS',
]);

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

export function corsHeaders(extra = {}) {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    ...extra,
  };
}

function jsonResponse(body, status = 200, cacheSeconds = 21600) {
  return new Response(JSON.stringify(body), {
    status,
    headers: corsHeaders({
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': status === 200 ? `public, max-age=1800, s-maxage=${cacheSeconds}` : 'no-store',
    }),
  });
}

export function onRequestOptions() {
  return new Response(null, { status: 204, headers: corsHeaders() });
}

function normalizeSymbol(sym) {
  return String(sym || '').trim().toUpperCase().replace(/\./g, '-');
}

function parseMoney(raw) {
  const s = String(raw ?? '').replace(/[^0-9.]/g, '');
  if (!s) return 0;
  const n = Number(s);
  return Number.isFinite(n) ? n : 0;
}

function parseNumber(raw) {
  const s = String(raw ?? '').replace(/[^0-9.\-]/g, '');
  if (!s || s === '-' || s === '.') return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function mapTiming(raw) {
  const s = String(raw ?? '').toLowerCase();
  if (s.includes('pre-market') || s.includes('premarket')) return 'BMO';
  if (s.includes('after-hours') || s.includes('afterhours') || s.includes('post-market')) return 'AMC';
  return null;
}

function isIncluded(symbol, marketCapUsd) {
  return US_INDEX_UNIVERSE.has(normalizeSymbol(symbol)) || marketCapUsd >= BIG_CAP_USD;
}

/** 해당 월의 평일(월~금) 날짜 목록 YYYY-MM-DD */
function weekdaysOfMonth(month) {
  const [y, m] = month.split('-').map(Number);
  const days = [];
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  for (let d = 1; d <= last; d += 1) {
    const dt = new Date(Date.UTC(y, m - 1, d));
    const wd = dt.getUTCDay();
    if (wd === 0 || wd === 6) continue;
    days.push(`${month}-${String(d).padStart(2, '0')}`);
  }
  return days;
}

async function fetchNasdaqDay(date) {
  const res = await fetch(`${NASDAQ_EARNINGS_URL}?date=${date}`, {
    headers: {
      'User-Agent': UA,
      Accept: 'application/json, text/plain, */*',
      'Accept-Language': 'en-US,en;q=0.9',
      Origin: 'https://www.nasdaq.com',
      Referer: 'https://www.nasdaq.com/',
    },
    cf: { cacheTtl: 21600, cacheEverything: true },
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) throw new Error(`nasdaq ${res.status}`);
  const json = await res.json();
  const rows = json?.data?.rows;
  return Array.isArray(rows) ? rows : [];
}

function mapNasdaqRow(row, date) {
  const symbol = normalizeSymbol(row?.symbol);
  const marketCapUsd = parseMoney(row?.marketCap);
  if (!symbol || !isIncluded(symbol, marketCapUsd)) return null;
  return {
    date,
    symbol,
    name: String(row?.name || symbol).trim(),
    time: mapTiming(row?.time),
    epsForecast: parseNumber(row?.epsForecast),
    epsForecastRaw: row?.epsForecast ? String(row.epsForecast).trim() : null,
    fiscalQuarterEnding: row?.fiscalQuarterEnding ? String(row.fiscalQuarterEnding).trim() : null,
    marketCapUsd: marketCapUsd || null,
    /** 지난 날짜(이미 발표)는 실제 EPS·서프라이즈, 다가오는 날짜는 전년 EPS·전년 발표일을 준다 */
    epsActual: parseNumber(row?.eps),
    epsActualRaw: row?.eps ? String(row.eps).trim() : null,
    surprisePct: parseNumber(row?.surprise),
    lastYearEPS: parseNumber(row?.lastYearEPS),
    lastYearEPSRaw: row?.lastYearEPS ? String(row.lastYearEPS).trim() : null,
    lastYearReportDate: row?.lastYearRptDt ? String(row.lastYearRptDt).trim() : null,
    noOfEsts: row?.noOfEsts != null && String(row.noOfEsts).trim() !== '' ? Number(row.noOfEsts) || null : null,
    source: 'nasdaq',
  };
}

/** Alpha Vantage 회사명은 전부 대문자(APPLE INC) — 표시용으로 Title Case 로 바꿔 준다 */
function prettifyName(raw) {
  const s = String(raw || '').trim();
  if (!s || s !== s.toUpperCase()) return s;
  return s.split(/\s+/).map((w) => (/^[A-Z0-9&.\-\/]+$/.test(w) && w.length <= 3 ? w : w.charAt(0) + w.slice(1).toLowerCase())).join(' ');
}

/** Alpha Vantage EARNINGS_CALENDAR CSV 폴백 (3개월 전망) */
async function fetchAlphaVantageMonth(month) {
  const res = await fetch(ALPHA_VANTAGE_URL, {
    headers: { 'User-Agent': UA, Accept: 'text/csv, text/plain, */*' },
    cf: { cacheTtl: 21600, cacheEverything: true },
  });
  if (!res.ok) throw new Error(`alphavantage ${res.status}`);
  const text = await res.text();
  const lines = text.split(/\r?\n/).slice(1);
  const out = [];
  for (const line of lines) {
    if (!line.trim()) continue;
    const cols = line.split(',');
    if (cols.length < 7) continue;
    const [symbolRaw, nameRaw, reportDate, fiscalDateEnding, estimate, currency, timeOfTheDay] = cols;
    if (!String(reportDate).startsWith(month)) continue;
    if (currency && currency !== 'USD') continue;
    const symbol = normalizeSymbol(symbolRaw);
    if (!US_INDEX_UNIVERSE.has(symbol)) continue;
    const eps = parseNumber(estimate);
    out.push({
      date: reportDate,
      symbol,
      name: prettifyName(nameRaw) || symbol,
      time: mapTiming(timeOfTheDay),
      epsForecast: eps,
      epsForecastRaw: eps != null ? `$${eps}` : null,
      fiscalQuarterEnding: fiscalDateEnding || null,
      marketCapUsd: null,
      epsActual: null,
      epsActualRaw: null,
      surprisePct: null,
      lastYearEPS: null,
      lastYearEPSRaw: null,
      lastYearReportDate: null,
      noOfEsts: null,
      source: 'alphavantage',
    });
  }
  return out;
}

function dedupe(rows) {
  const seen = new Set();
  return rows.filter((r) => {
    const key = `${r.date}|${r.symbol}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).sort((a, b) => (a.date === b.date ? a.symbol.localeCompare(b.symbol) : a.date.localeCompare(b.date)));
}

export async function onRequestGet(context) {
  const url = new URL(context.request.url);
  /** 진단용: /api/us-earnings?debug=1&date=YYYY-MM-DD — 나스닥 1일치만 조회해 소요 시간·상태를 반환 */
  if (url.searchParams.get('debug') === '1') {
    const d = String(url.searchParams.get('date') || new Date().toISOString().slice(0, 10));
    const src = String(url.searchParams.get('src') || 'nasdaq');
    const t0 = Date.now();
    let target = `${NASDAQ_EARNINGS_URL}?date=${encodeURIComponent(d)}`;
    let headers = {
      'User-Agent': UA,
      Accept: 'application/json, text/plain, */*',
      'Accept-Language': 'en-US,en;q=0.9',
      Origin: 'https://www.nasdaq.com',
      Referer: 'https://www.nasdaq.com/',
    };
    if (src === 'av') {
      target = ALPHA_VANTAGE_URL;
      headers = { 'User-Agent': UA, Accept: 'text/csv, text/plain, */*' };
    } else if (src === 'nasdaq_min') {
      headers = { Accept: 'application/json' };
    } else if (src === 'nasdaq_ua') {
      headers = { 'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15' };
    } else if (src === 'nasdaq_www') {
      target = `https://www.nasdaq.com/api/calendar/earnings?date=${encodeURIComponent(d)}`;
    }
    try {
      const res = await fetch(target, { headers });
      const text = await res.text();
      return jsonResponse({ ok: true, src, date: d, status: res.status, ms: Date.now() - t0, bytes: text.length, sample: text.slice(0, 240) }, 200, 0);
    } catch (e) {
      return jsonResponse({ ok: false, src, date: d, ms: Date.now() - t0, name: e?.name, message: e?.message, error: String(e) }, 200, 0);
    }
  }
  const month = String(url.searchParams.get('month') || '').trim();
  if (!MONTH_RE.test(month)) {
    return jsonResponse({ ok: false, error: 'month 파라미터는 YYYY-MM 형식이어야 합니다.' }, 400, 0);
  }

  const days = weekdaysOfMonth(month);
  const failedDays = [];
  const collected = [];
  let nasdaqError = null;

  /** 첫 날짜로 먼저 찔러 본다 — Cloudflare 에서 api.nasdaq.com 이 막히는 경우(520) 23일치를 헛되이 시도하지 않는다 */
  if (days.length > 0) {
    try {
      const firstRows = await fetchNasdaqDay(days[0]);
      for (const row of firstRows) {
        const ev = mapNasdaqRow(row, days[0]);
        if (ev) collected.push(ev);
      }
      if (days.length > 1) {
        const settled = await Promise.allSettled(days.slice(1).map((d) => fetchNasdaqDay(d)));
        settled.forEach((s, i) => {
          const d = days[i + 1];
          if (s.status === 'fulfilled') {
            for (const row of s.value) {
              const ev = mapNasdaqRow(row, d);
              if (ev) collected.push(ev);
            }
          } else {
            failedDays.push(d);
          }
        });
      }
    } catch (e) {
      nasdaqError = e?.message || String(e);
      failedDays.push(...days);
    }
  }

  let events = dedupe(collected);
  let source = 'nasdaq';
  let fallbackError = null;

  // Nasdaq 결과가 비었거나 막혔을 때 Alpha Vantage(3개월 전망) 폴백
  if (events.length === 0) {
    try {
      const av = await fetchAlphaVantageMonth(month);
      if (av.length > 0) {
        events = dedupe(av);
        source = 'alphavantage';
      }
    } catch (e) {
      fallbackError = e?.message || String(e);
    }
  }

  if (events.length === 0 && failedDays.length === days.length && (fallbackError || !source)) {
    /** Nasdaq 도 막혔고 Alpha Vantage 폴백도 오류일 때만 실패로 응답 */
    return jsonResponse({
      ok: false,
      month,
      source: null,
      error: `실적 캘린더를 불러오지 못했습니다. (Nasdaq: ${nasdaqError || '응답 없음'}${fallbackError ? `, AlphaVantage: ${fallbackError}` : ''})`,
      events: [],
    }, 502, 0);
  }

  return jsonResponse({
    ok: true,
    month,
    source,
    updatedAt: new Date().toISOString(),
    failedDays: failedDays.length,
    count: events.length,
    events,
  });
}
