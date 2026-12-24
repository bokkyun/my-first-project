import { useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from '../lib/supabase';
import { coversAllBuySignalTypes } from '../constants/buySignalTypes';
import {
  CRYPTO_MARKET_FILTER,
  US_NASDAQ_MARKET,
  US_SP500_MARKET,
  cryptoCategoryColor,
  isCryptoBuySignalMarket,
  isUsBuySignalMarket,
} from '../constants/buySignalMarkets';
import { groupSignalRowsForDisplay } from '../utils/signalDisplayMerge';

export function toYmd(date) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return null;
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

/** FullCalendar datesSet 의 end 는 배타적이므로, lte 쿼리용 마지막 포함일(로컬 달력 기준) */
function exclusiveEndToInclusiveLastYmd(exclusiveEnd) {
  if (!(exclusiveEnd instanceof Date) || Number.isNaN(exclusiveEnd.getTime())) return null;
  const last = new Date(exclusiveEnd.getTime() - 1);
  return toYmd(last);
}

function addDaysToYmd(ymd, deltaDays) {
  if (!ymd || typeof ymd !== 'string') return ymd;
  const parts = ymd.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => Number.isNaN(n))) return ymd;
  const [y, m, d] = parts;
  const dt = new Date(y, m - 1, d);
  dt.setDate(dt.getDate() + deltaDays);
  return toYmd(dt);
}

/** YYYY-MM-DD 두 끝(포함) 사이 일 수 */
function spanDaysInclusive(startYmd, endYmd) {
  if (!startYmd || !endYmd) return 0;
  const partsS = startYmd.split('-').map(Number);
  const partsE = endYmd.split('-').map(Number);
  if (partsS.length !== 3 || partsE.length !== 3) return 0;
  const [y1, m1, d1] = partsS;
  const [y2, m2, d2] = partsE;
  const t1 = new Date(y1, m1 - 1, d1).getTime();
  const t2 = new Date(y2, m2 - 1, d2).getTime();
  if (Number.isNaN(t1) || Number.isNaN(t2)) return 0;
  return Math.round((t2 - t1) / 86400000) + 1;
}

/**
 * 주·일 뷰처럼 화면에 잡힌 기간이 짧을 때 시그널만 너무 좁게 조회되는 것을 막기 위해
 * 최소 일수(기본 42일)가 되도록 앞뒤로 늘린 조회 구간.
 */
function widenSignalQueryYmdRange(startYmd, endYmd, minSpanDays = 42) {
  if (!startYmd || !endYmd) return { start: startYmd, end: endYmd };
  const span = spanDaysInclusive(startYmd, endYmd);
  if (span >= minSpanDays) return { start: startYmd, end: endYmd };
  const pad = Math.ceil((minSpanDays - span) / 2);
  return {
    start: addDaysToYmd(startYmd, -pad),
    end: addDaysToYmd(endYmd, pad),
  };
}

function categoryColor(category, market) {
  const m = String(market || '').trim();
  if (m === US_SP500_MARKET) return '#283593';
  if (m === US_NASDAQ_MARKET) return '#ad1457';
  if (isCryptoBuySignalMarket(m)) return cryptoCategoryColor(m);
  if (category === '추세') return '#1976d2';
  if (category === '모멘텀') return '#2e7d32';
  if (category === '볼린저') return '#6a1b9a';
  return '#455a64';
}

/** 종목명에 스팩(SPAC)이 포함되면 표시·저장 대상에서 제외 (scanner.py 와 동일 규칙) */
export function isSpacSignalRow(row) {
  const name = String(row?.name ?? '').trim();
  if (!name) return false;
  if (name.includes('스팩')) return true;
  if (name.toUpperCase().includes('SPAC')) return true;
  return false;
}

/** PostgREST 한 번에 가져오는 행 수(초과 시 range 로 이어 받음) */
const SIGNAL_PAGE_SIZE = 1000;
/** 비정상적으로 큰 응답 방지 */
const SIGNAL_FETCH_MAX_ROWS = 150_000;
/** 병렬 페이지네이션 동시 요청 수 — 한 달치(약 26페이지)를 한 번에 받도록 HTTP/2 멀티플렉싱 활용 */
const SIGNAL_PAGE_CONCURRENCY = 26;
/** 페이지 요청 일시 오류 시 재시도 횟수 */
const SIGNAL_PAGE_RETRY = 1;
/** 같은 범위를 짧은 시간 안에 다시 부를 때 네트워크 재요청 없이 재사용하는 메모리 캐시 TTL */
const SIGNAL_MEMORY_CACHE_TTL_MS = 30_000;
/** Stale-While-Revalidate 용 localStorage 캐시 (최근 2개 range만 유지) */
const SIGNAL_CACHE_STORAGE_PREFIX = 'moneycal.signalRowsCache.v1:';
const SIGNAL_CACHE_STORAGE_INDEX_KEY = 'moneycal.signalRowsCache.v1.index';
const SIGNAL_CACHE_MAX_ENTRIES = 2;
const SIGNAL_CACHE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
/** 배치 적재 후에도 반영되도록 주기적 재조회(ms) */
export const SIGNAL_POLL_INTERVAL_MS = 90_000;

const SIGNAL_SELECT_COLUMNS = 'date, code, name, market, signal_type, signal_category, signal_name';

/** 진행 중인 (startYmd, endYmd) 요청 — 훅 3개가 같은 범위를 동시에 불러도 네트워크는 1번만
 *  key -> { startYmd, endYmd, promise } */
const inFlightMap = new Map();
/** 최근 성공 응답 메모리 캐시: key -> { startYmd, endYmd, data, ts } */
const memoryCache = new Map();
/** localStorage 파싱 결과 임시 캐시: key -> rows (같은 틱에 3개 훅이 읽어도 한 번만 파싱) */
const storageReadCache = new Map();

function signalRangeKey(startYmd, endYmd) {
  return `${startYmd}|${endYmd}`;
}

// ---------------------------------------------------------------------------
// localStorage 캐시 (용량 절약을 위해 dict + 날짜별 묶음으로 압축)
// ---------------------------------------------------------------------------

function packSignalRowsForStorage(startYmd, endYmd, rows) {
  const dict = { m: [], st: [], sc: [], sn: [] };
  const idx = { m: new Map(), st: new Map(), sc: new Map(), sn: new Map() };
  const intern = (k, value) => {
    const s = value == null ? '' : String(value);
    let i = idx[k].get(s);
    if (i === undefined) {
      i = dict[k].length;
      idx[k].set(s, i);
      dict[k].push(s);
    }
    return i;
  };
  const byDate = new Map();
  for (const row of rows || []) {
    const date = String(row?.date ?? '');
    let list = byDate.get(date);
    if (!list) {
      list = [];
      byDate.set(date, list);
    }
    list.push([
      String(row?.code ?? ''),
      row?.name == null ? '' : String(row.name),
      intern('m', row?.market),
      intern('st', row?.signal_type),
      intern('sc', row?.signal_category),
      intern('sn', row?.signal_name),
    ]);
  }
  return { v: 1, s: startYmd, e: endYmd, t: Date.now(), d: dict, r: Array.from(byDate.entries()) };
}

function unpackSignalRowsFromStorage(obj) {
  if (!obj || obj.v !== 1 || !obj.d || !Array.isArray(obj.r)) return null;
  const dm = Array.isArray(obj.d.m) ? obj.d.m : [];
  const dst = Array.isArray(obj.d.st) ? obj.d.st : [];
  const dsc = Array.isArray(obj.d.sc) ? obj.d.sc : [];
  const dsn = Array.isArray(obj.d.sn) ? obj.d.sn : [];
  const rows = [];
  for (const entry of obj.r) {
    if (!Array.isArray(entry) || !Array.isArray(entry[1])) continue;
    const date = String(entry[0] ?? '');
    for (const a of entry[1]) {
      if (!Array.isArray(a)) continue;
      rows.push({
        date,
        code: a[0] ?? '',
        name: a[1] ?? '',
        market: dm[a[2]] ?? '',
        signal_type: dst[a[3]] ?? '',
        signal_category: dsc[a[4]] ?? '',
        signal_name: dsn[a[5]] ?? '',
      });
    }
  }
  return rows;
}

function readSignalCacheIndex() {
  try {
    const raw = window.localStorage.getItem(SIGNAL_CACHE_STORAGE_INDEX_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((it) => it && typeof it.k === 'string');
  } catch {
    return [];
  }
}

function writeSignalRowsToStorage(startYmd, endYmd, rows) {
  if (typeof window === 'undefined' || !window.localStorage) return;
  const key = signalRangeKey(startYmd, endYmd);
  const storageKey = SIGNAL_CACHE_STORAGE_PREFIX + key;
  try {
    const payload = JSON.stringify(packSignalRowsForStorage(startYmd, endYmd, rows));
    storageReadCache.set(key, rows);
    const now = Date.now();
    let others = readSignalCacheIndex().filter((it) => it.k !== key);
    others.sort((a, b) => (b.t || 0) - (a.t || 0));
    while (others.length > SIGNAL_CACHE_MAX_ENTRIES - 1) {
      const dropped = others.pop();
      if (dropped?.k) {
        try { window.localStorage.removeItem(SIGNAL_CACHE_STORAGE_PREFIX + dropped.k); } catch { /* ignore */ }
      }
    }
    try {
      window.localStorage.setItem(storageKey, payload);
      window.localStorage.setItem(
        SIGNAL_CACHE_STORAGE_INDEX_KEY,
        JSON.stringify([{ k: key, t: now }, ...others]),
      );
    } catch {
      // QuotaExceededError 등: 다른 항목을 모두 비우고 이번 항목만 다시 저장 시도
      for (const it of others) {
        try { window.localStorage.removeItem(SIGNAL_CACHE_STORAGE_PREFIX + it.k); } catch { /* ignore */ }
      }
      try {
        window.localStorage.setItem(storageKey, payload);
        window.localStorage.setItem(SIGNAL_CACHE_STORAGE_INDEX_KEY, JSON.stringify([{ k: key, t: now }]));
      } catch {
        // 그래도 저장할 수 없으면 캐시 없이 동작 (기능에는 영향 없음)
        try { window.localStorage.removeItem(storageKey); } catch { /* ignore */ }
        try { window.localStorage.setItem(SIGNAL_CACHE_STORAGE_INDEX_KEY, JSON.stringify([])); } catch { /* ignore */ }
      }
    }
  } catch {
    // 직렬화 실패 등은 무시
  }
}

function readSignalRowsFromStorage(startYmd, endYmd) {
  if (typeof window === 'undefined' || !window.localStorage) return null;
  const key = signalRangeKey(startYmd, endYmd);
  if (storageReadCache.has(key)) return storageReadCache.get(key);
  try {
    const raw = window.localStorage.getItem(SIGNAL_CACHE_STORAGE_PREFIX + key);
    if (!raw) return null;
    const obj = JSON.parse(raw);
    if (!obj || obj.v !== 1 || obj.s !== startYmd || obj.e !== endYmd) return null;
    if (typeof obj.t === 'number' && Date.now() - obj.t > SIGNAL_CACHE_MAX_AGE_MS) return null;
    const rows = unpackSignalRowsFromStorage(obj);
    if (!rows) return null;
    storageReadCache.set(key, rows);
    if (storageReadCache.size > 4) {
      const oldestKey = storageReadCache.keys().next().value;
      storageReadCache.delete(oldestKey);
    }
    return rows;
  } catch {
    return null;
  }
}

/** 화면 즉시 표시용 캐시 조회 (메모리 → localStorage) */
function readSignalRowsFromCache(startYmd, endYmd) {
  const key = signalRangeKey(startYmd, endYmd);
  const mem = memoryCache.get(key);
  if (mem && Array.isArray(mem.data)) return mem.data;
  return readSignalRowsFromStorage(startYmd, endYmd);
}

// ---------------------------------------------------------------------------
// 네트워크 조회 — 첫 페이지에서 count 를 받아 나머지 페이지는 병렬로
// ---------------------------------------------------------------------------

function fetchSignalsPage(startYmd, endYmd, offset, withCount = false) {
  return supabase
    .from('signals')
    .select(SIGNAL_SELECT_COLUMNS, withCount ? { count: 'exact' } : undefined)
    .gte('date', startYmd)
    .lte('date', endYmd)
    // 페이지 경계가 겹치지 않도록 (date, code, signal_type) 유니크 인덱스 순서로 고정
    .order('date', { ascending: true })
    .order('code', { ascending: true })
    .order('signal_type', { ascending: true })
    .range(offset, offset + SIGNAL_PAGE_SIZE - 1);
}

async function fetchSignalsPageWithRetry(startYmd, endYmd, offset, withCount = false) {
  let lastResult = null;
  for (let attempt = 0; attempt <= SIGNAL_PAGE_RETRY; attempt += 1) {
    const res = await fetchSignalsPage(startYmd, endYmd, offset, withCount);
    if (!res?.error) return res || { data: [], error: null, count: null };
    lastResult = res;
    if (attempt < SIGNAL_PAGE_RETRY) {
      await new Promise((resolve) => setTimeout(resolve, 250 * (attempt + 1)));
    }
  }
  return lastResult;
}

async function mapWithConcurrency(items, limit, fn) {
  const out = new Array(items.length);
  let cursor = 0;
  const workerCount = Math.max(1, Math.min(limit, items.length));
  const workers = Array.from({ length: workerCount }, async () => {
    for (;;) {
      const i = cursor;
      cursor += 1;
      if (i >= items.length) return;
      out[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return out;
}

async function fetchSignalsFromNetwork(startYmd, endYmd) {
  // 1) 첫 페이지 + 전체 count
  const first = await fetchSignalsPageWithRetry(startYmd, endYmd, 0, true);
  if (first?.error) return { data: null, error: first.error };
  const chunks = [first.data || []];
  const total = typeof first.count === 'number' ? first.count : null;

  if (total == null) {
    // count 를 받지 못한 경우: 기존과 같은 순차 페이지네이션으로 폴백
    let offset = SIGNAL_PAGE_SIZE;
    let lastLen = chunks[0].length;
    let fetched = chunks[0].length;
    while (lastLen >= SIGNAL_PAGE_SIZE && offset < SIGNAL_FETCH_MAX_ROWS && fetched < SIGNAL_FETCH_MAX_ROWS) {
      const res = await fetchSignalsPageWithRetry(startYmd, endYmd, offset, false);
      if (res?.error) return { data: null, error: res.error };
      const chunk = res.data || [];
      chunks.push(chunk);
      fetched += chunk.length;
      lastLen = chunk.length;
      offset += SIGNAL_PAGE_SIZE;
    }
  } else if (total > SIGNAL_PAGE_SIZE) {
    const maxRows = Math.min(total, SIGNAL_FETCH_MAX_ROWS);
    const offsets = [];
    for (let off = SIGNAL_PAGE_SIZE; off < maxRows; off += SIGNAL_PAGE_SIZE) offsets.push(off);
    const results = await mapWithConcurrency(
      offsets,
      SIGNAL_PAGE_CONCURRENCY,
      (off) => fetchSignalsPageWithRetry(startYmd, endYmd, off, false),
    );
    for (const res of results) {
      if (res?.error) return { data: null, error: res.error };
      chunks.push(res?.data || []);
    }
    // count 산정 이후 새 행이 들어와 마지막 페이지가 꽉 찼다면 이어서 필요한 만큼만 더 받는다
    let nextOffset = offsets.length
      ? offsets[offsets.length - 1] + SIGNAL_PAGE_SIZE
      : SIGNAL_PAGE_SIZE;
    let lastLen = chunks[chunks.length - 1]?.length ?? 0;
    let fetched = total;
    while (lastLen >= SIGNAL_PAGE_SIZE && nextOffset < SIGNAL_FETCH_MAX_ROWS && fetched < SIGNAL_FETCH_MAX_ROWS) {
      const res = await fetchSignalsPageWithRetry(startYmd, endYmd, nextOffset, false);
      if (res?.error) return { data: null, error: res.error };
      const chunk = res.data || [];
      chunks.push(chunk);
      fetched += chunk.length;
      lastLen = chunk.length;
      nextOffset += SIGNAL_PAGE_SIZE;
    }
  }

  const all = [];
  const seen = new Set();
  for (const chunk of chunks) {
    for (const row of chunk) {
      const k = `${row.date}|${row.code}|${row.signal_type}`;
      if (seen.has(k)) continue;
      seen.add(k);
      all.push(row);
      if (all.length >= SIGNAL_FETCH_MAX_ROWS) break;
    }
    if (all.length >= SIGNAL_FETCH_MAX_ROWS) break;
  }
  return { data: all, error: null };
}

function findFreshCoveringMemoryCache(startYmd, endYmd) {
  const now = Date.now();
  for (const entry of memoryCache.values()) {
    if (!entry || !Array.isArray(entry.data)) continue;
    if (now - entry.ts > SIGNAL_MEMORY_CACHE_TTL_MS) continue;
    if (entry.startYmd <= startYmd && entry.endYmd >= endYmd) return entry;
  }
  return null;
}

/**
 * 날짜 범위의 시그널 행을 가져옵니다.
 * - 같은 (startYmd, endYmd) 를 동시에 여러 훅이 불러도 네트워크 요청은 1번만 나갑니다(in-flight 공유).
 * - 첫 페이지 count 로 전체 행 수를 받아 나머지 페이지는 병렬로 받아옵니다.
 * - 짧은 TTL 동안은 메모리 캐시를 재사용하며, 더 넓은 범위를 막 받아왔으면 그 안에서 잘라 씁니다.
 */
export async function fetchSignalsForDateRange(startYmd, endYmd) {
  if (!startYmd || !endYmd) return { data: [], error: null };
  const key = signalRangeKey(startYmd, endYmd);

  const inFlight = inFlightMap.get(key);
  if (inFlight) return inFlight.promise;

  const exactMem = memoryCache.get(key);
  if (exactMem && Date.now() - exactMem.ts <= SIGNAL_MEMORY_CACHE_TTL_MS) {
    return { data: exactMem.data, error: null };
  }
  const covering = findFreshCoveringMemoryCache(startYmd, endYmd);
  if (covering) {
    const subset = covering.data.filter((r) => r.date >= startYmd && r.date <= endYmd);
    memoryCache.set(key, { startYmd, endYmd, data: subset, ts: covering.ts });
    return { data: subset, error: null };
  }

  /** 지금 진행 중인 더 넓은 범위 요청이 이 구간을 덮으면 그 결과를 그대로 잘라 쓴다
   *  (예: 오늘 하루 핫시그널 조회가 같은 틱에 시작한 달력 전체 범위 요청과 겹쳐도 추가 요청 없음) */
  for (const entry of inFlightMap.values()) {
    if (entry.startYmd <= startYmd && entry.endYmd >= endYmd) {
      const res = await entry.promise;
      if (res?.error || !Array.isArray(res?.data)) return res || { data: null, error: res?.error || null };
      const subset = res.data.filter((r) => r.date >= startYmd && r.date <= endYmd);
      const ts = Date.now();
      memoryCache.set(key, { startYmd, endYmd, data: subset, ts });
      return { data: subset, error: null };
    }
  }

  const entry = { startYmd, endYmd, promise: null };
  const promise = (async () => {
    const res = await fetchSignalsFromNetwork(startYmd, endYmd);
    if (!res.error && Array.isArray(res.data)) {
      const ts = Date.now();
      memoryCache.set(key, { startYmd, endYmd, data: res.data, ts });
      if (memoryCache.size > 4) {
        const oldest = [...memoryCache.entries()].sort((a, b) => a[1].ts - b[1].ts)[0];
        if (oldest && oldest[0] !== key) memoryCache.delete(oldest[0]);
      }
      writeSignalRowsToStorage(startYmd, endYmd, res.data);
    }
    return res;
  })();
  entry.promise = promise;

  inFlightMap.set(key, entry);
  try {
    return await promise;
  } finally {
    if (inFlightMap.get(key) === entry) inFlightMap.delete(key);
  }
}

/**
 * 받아온 시그널 행에 시장·신호유형 필터를 적용하고 캘린더 이벤트 형식으로 변환합니다.
 */
function buildSignalEventsFromRows(rows, enabledSignalTypes, markets) {
  let filtered = rows || [];
  /**
   * 전체 종류가 켜진 상태에서 서버에 .in(signal_type, …)을 걸면,
   * DB 값이 상수와 한 글자만 달라도 0건이 됩니다. 날짜로만 받은 뒤 클라이언트에서 골라 냅니다.
   * — 전부 켬: 필터 생략(DB에만 있는 타입도 표시). — 일부만: 체크된 타입만.
   * — 체크 0개: 기존과 같이 필터 없이 전부(사이드바에서 보통 매수 시그널 자체를 끔).
   */
  if (enabledSignalTypes.length > 0 && !coversAllBuySignalTypes(enabledSignalTypes)) {
    const allow = new Set(enabledSignalTypes);
    filtered = filtered.filter((r) => allow.has(r.signal_type));
  }

  if (markets === CRYPTO_MARKET_FILTER) {
    filtered = filtered.filter((r) => isCryptoBuySignalMarket(r.market));
  } else if (Array.isArray(markets) && markets.length > 0) {
    const allowMarkets = new Set(markets);
    filtered = filtered.filter((r) => allowMarkets.has(String(r.market || '').trim()));
  }

  filtered = filtered.filter((r) => !isSpacSignalRow(r));

  const groups = groupSignalRowsForDisplay(filtered);
  return groups.map((grp) => {
    const sorted = grp;
    const row = sorted[0];
    const multi = sorted.length > 1;
    const indicatorLabels = [
      ...new Set(
        sorted.map((r) => String(r.signal_name || r.signal_type || '').trim()).filter(Boolean),
      ),
    ];
    const stock = row.name || row.code;
    const prefix = isCryptoBuySignalMarket(row.market)
      ? '🪙 '
      : (isUsBuySignalMarket(row.market) ? '🇺🇸 ' : '');
    const title = multi
      ? `${prefix}[${row.signal_category || '시그널'}] ${stock}`
      : `${prefix}[${row.signal_category || '시그널'}] ${stock} ${row.signal_name || row.signal_type}`;
    const codeKey = String(row.code ?? '').trim() || `name:${String(row.name ?? '').trim()}`;
    const id = multi
      ? `signal-${row.date}-${codeKey}-${row.signal_category || '기타'}-merged`
      : `signal-${row.date}-${row.code}-${row.signal_type}`;
    return {
      id,
      title,
      starts_at: `${row.date}T16:00:00+09:00`,
      ends_at: `${row.date}T16:30:00+09:00`,
      is_all_day: false,
      color: categoryColor(row.signal_category, row.market),
      _external: 'signal',
      _signalRow: row,
      _signalMergedRows: multi ? sorted : undefined,
      _signalIndicatorLabels: indicatorLabels,
    };
  });
}

/**
 * signals 테이블 데이터를 캘린더 이벤트 형식으로 변환해 제공합니다.
 * 각 시그널은 해당 날짜 16:00~16:30 일정으로 렌더링됩니다.
 * 매수 시그널 표시가 켜져 있으면 일정 간격으로 재조회하여, 배치 적재 후에도 새로고침 없이 반영됩니다.
 * 같은 범위의 캐시가 있으면 즉시 표시하고(Stale-While-Revalidate) 뒤에서 최신 데이터로 갱신합니다.
 */
export function useSignalEvents(enabled, viewRange, enabledSignalTypes = [], markets = null) {
  const [events, setEvents] = useState([]);
  const [error, setError] = useState(null);

  const range = useMemo(() => {
    const start = toYmd(viewRange?.start);
    const endFromExclusive = exclusiveEndToInclusiveLastYmd(viewRange?.end);
    const endFallback = toYmd(viewRange?.end);
    const end = endFromExclusive || endFallback;
    if (!start || !end) return { start, end };
    return widenSignalQueryYmdRange(start, end);
  }, [viewRange?.start, viewRange?.end]);

  const enabledTypesKey = useMemo(
    () => [...enabledSignalTypes].sort().join('|'),
    [enabledSignalTypes],
  );

  const marketsKey = useMemo(
    () => (Array.isArray(markets) ? [...markets].sort().join('|') : ''),
    [markets],
  );

  /** 이 훅 인스턴스에서 네트워크로 최신 데이터를 반영한 범위 키 */
  const freshKeyRef = useRef(null);

  useEffect(() => {
    let active = true;

    if (!enabled || !range.start || !range.end) {
      freshKeyRef.current = null;
      setEvents([]);
      setError(null);
      return undefined;
    }

    const rangeKey = signalRangeKey(range.start, range.end);
    let hasCachedShown = false;

    // Stale-While-Revalidate: 캐시(메모리 → localStorage)가 있으면 즉시 화면에 표시
    if (freshKeyRef.current !== rangeKey) {
      const cachedRows = readSignalRowsFromCache(range.start, range.end);
      if (cachedRows) {
        hasCachedShown = true;
        setEvents(buildSignalEventsFromRows(cachedRows, enabledSignalTypes, markets));
        setError(null);
      }
    }

    async function run() {
      try {
        const { data, error: fetchError } = await fetchSignalsForDateRange(range.start, range.end);

        if (!active) return;

        if (fetchError) {
          if (!hasCachedShown && freshKeyRef.current !== rangeKey) setEvents([]);
          setError(fetchError.message || String(fetchError));
          return;
        }

        freshKeyRef.current = rangeKey;
        setEvents(buildSignalEventsFromRows(data || [], enabledSignalTypes, markets));
        setError(null);
      } catch (e) {
        if (!active) return;
        if (!hasCachedShown && freshKeyRef.current !== rangeKey) setEvents([]);
        setError(e?.message ? String(e.message) : String(e));
      }
    }

    void run();

    const intervalId = window.setInterval(() => {
      void run();
    }, SIGNAL_POLL_INTERVAL_MS);

    const onVisibility = () => {
      if (document.visibilityState === 'visible') void run();
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      active = false;
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', onVisibility);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 배열 참조 대신 키(enabledTypesKey·marketsKey)로 재조회
  }, [enabled, range.start, range.end, enabledTypesKey, marketsKey]);

  return { events, error };
}
