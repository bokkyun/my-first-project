import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import {
  fetchSignalsForDateRange,
  isSpacSignalRow,
  SIGNAL_POLL_INTERVAL_MS,
  toYmd,
} from './useSignalEvents';
import { KR_BUY_SIGNAL_MARKETS, US_BUY_SIGNAL_MARKETS } from '../constants/buySignalMarkets';

const DEFAULT_MIN_SIGNAL_COUNT = 3;
const DEFAULT_LIMIT = 8;
/** 영어 모드에서 US 시그널이 오늘 없을 때 거슬러 찾아볼 최대 일수 */
const US_FALLBACK_LOOKBACK_DAYS = 45;
const US_SIGNAL_SELECT_COLUMNS = 'date, code, name, market, signal_type, signal_category, signal_name';

function addDaysToYmd(ymd, deltaDays) {
  if (!ymd || typeof ymd !== 'string') return ymd;
  const parts = ymd.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => Number.isNaN(n))) return ymd;
  const [y, m, d] = parts;
  const dt = new Date(y, m - 1, d);
  dt.setDate(dt.getDate() + deltaDays);
  return toYmd(dt);
}

export function buildHotSignalStocks(rows, minSignalCount = DEFAULT_MIN_SIGNAL_COUNT, limit = DEFAULT_LIMIT) {
  const byStock = new Map();

  for (const row of rows || []) {
    if (isSpacSignalRow(row)) continue;

    const code = String(row.code ?? '').trim();
    const name = String(row.name ?? '').trim();
    const stockKey = code || `name:${name}`;
    const signalType = String(row.signal_type ?? '').trim();
    if (!stockKey || !signalType) continue;

    if (!byStock.has(stockKey)) {
      byStock.set(stockKey, {
        code,
        name,
        market: row.market || '',
        signalTypes: new Map(),
      });
    }

    const stock = byStock.get(stockKey);
    if (!stock.signalTypes.has(signalType)) {
      stock.signalTypes.set(signalType, {
        type: signalType,
        name: row.signal_name || signalType,
        category: row.signal_category || '시그널',
      });
    }
  }

  return [...byStock.values()]
    .map((stock) => {
      const signals = [...stock.signalTypes.values()];
      return {
        code: stock.code,
        name: stock.name || stock.code,
        market: stock.market,
        signalCount: signals.length,
        signals,
      };
    })
    .filter((stock) => stock.signalCount >= minSignalCount)
    .sort((a, b) => {
      if (b.signalCount !== a.signalCount) return b.signalCount - a.signalCount;
      return String(a.name).localeCompare(String(b.name), 'ko');
    })
    .slice(0, limit);
}

/**
 * 영어 모드: 오늘 날짜에 US 상위 시그널(>= minSignalCount)이 있으면 그 날짜를,
 * 없으면 가장 최근 US 시그널 날짜의 상위 종목을 반환한다.
 */
async function fetchUsHotSignalSnapshot({ minSignalCount, limit }) {
  const todayYmd = toYmd(new Date());
  const fromYmd = addDaysToYmd(todayYmd, -US_FALLBACK_LOOKBACK_DAYS);
  const { data, error } = await supabase
    .from('signals')
    .select(US_SIGNAL_SELECT_COLUMNS)
    .in('market', US_BUY_SIGNAL_MARKETS)
    .gte('date', fromYmd)
    .lte('date', todayYmd)
    .order('date', { ascending: false })
    .limit(20000);
  if (error) return { data: null, error };

  const byDate = new Map();
  for (const row of data || []) {
    const d = String(row?.date ?? '').slice(0, 10);
    if (!d) continue;
    if (!byDate.has(d)) byDate.set(d, []);
    byDate.get(d).push(row);
  }

  const dates = [...byDate.keys()].sort().reverse();
  for (const d of dates) {
    const stocks = buildHotSignalStocks(byDate.get(d), minSignalCount, limit);
    if (stocks.length > 0) return { data: { date: d, stocks }, error: null };
  }
  return { data: { date: todayYmd, stocks: [] }, error: null };
}

export function useTodayHotSignalStocks({
  minSignalCount = DEFAULT_MIN_SIGNAL_COUNT,
  limit = DEFAULT_LIMIT,
  lang = 'ko',
  /** false 면 조회하지 않는다 — 달력이 표시 범위를 정하기 전에 따로 오늘 하루를 먼저 불러 중복 요청이 생기는 것을 막는다 */
  enabled = true,
} = {}) {
  const [stocks, setStocks] = useState([]);
  const [date, setDate] = useState(() => toYmd(new Date()));
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!enabled) {
      setStocks([]);
      setLoading(false);
      return undefined;
    }
    let active = true;

    async function run() {
      const todayYmd = toYmd(new Date());
      if (!todayYmd) {
        if (active) {
          setStocks([]);
          setDate(null);
          setLoading(false);
          setError(lang === 'en' ? 'Could not determine today’s date.' : '오늘 날짜를 계산하지 못했습니다.');
        }
        return;
      }

      if (active) {
        setDate(todayYmd);
        setLoading(true);
      }

      try {
        if (lang === 'en') {
          const { data, error: fetchError } = await fetchUsHotSignalSnapshot({ minSignalCount, limit });
          if (!active) return;
          if (fetchError) {
            setStocks([]);
            setError(fetchError.message || String(fetchError));
            setLoading(false);
            return;
          }
          setStocks(data?.stocks || []);
          setDate(data?.date || todayYmd);
          setError(null);
          setLoading(false);
          return;
        }

        const { data, error: fetchError } = await fetchSignalsForDateRange(todayYmd, todayYmd);
        if (!active) return;

        if (fetchError) {
          setStocks([]);
          setError(fetchError.message || String(fetchError));
          setLoading(false);
          return;
        }

        setStocks(buildHotSignalStocks(
          (data || []).filter((row) => KR_BUY_SIGNAL_MARKETS.includes(String(row.market || '').trim())),
          minSignalCount,
          limit,
        ));
        setError(null);
        setLoading(false);
      } catch (e) {
        if (!active) return;
        setStocks([]);
        setError(e?.message ? String(e.message) : String(e));
        setLoading(false);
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
  }, [enabled, limit, minSignalCount, lang]);

  return { stocks, date, loading, error };
}
