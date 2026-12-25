import { useState, useEffect, useCallback, useMemo } from 'react';
import {
  dartListPath,
  fetchDartListAllPages,
  mapDartReportRowToCalendarEvent,
  isDartProvisionalEarningsRow,
  getMonthRangeYmd8,
  buildDartListQuery,
} from '../utils/opendartIpoApi';
import { cachedAsync } from '../utils/asyncCache';

/** 같은 구간(잠정실적 공시 목록)을 짧은 시간 안에 다시 부를 때(월 이동 후 복귀·datesSet 중복) 재사용 */
const DART_REPORT_CACHE_MS = 10 * 60 * 1000;

/**
 * 국내기업 실적발표 = 거래소 공정공시(I002) 중 «영업(잠정)실적(공정공시)» 계열만.
 *
 * 이전에는 정기공시(A·A001/A003)와 거래소 수시공시(I·I001)를 함께 불러왔는데,
 *   · DART list.json 이 pblntf_ty 와 pblntf_detail_ty 를 함께 주면 상세유형을 무시해
 *     사업보고서·분기보고서·수시공시 전체가 «실적»으로 쏟아졌고,
 *   · 공정공시(I002)만 단독으로 지정하면 실제 실적발표(잠정실적)만 정확히 조회됩니다.
 * (I002 단독 조회: 2026-11 약 388건, 2026-12 16건)
 */
const STREAMS = [
  {
    key: 'provisional',
    pblntf_ty: null,
    pblntf_detail_ty: 'I002',
    kindLabel: '실적발표',
    filterRow: isDartProvisionalEarningsRow,
  },
];

function periodicMaxPages() {
  const periodic = Number(import.meta.env.VITE_DART_PERIODIC_MAX_PAGES);
  if (Number.isFinite(periodic) && periodic >= 1) {
    return Math.min(Math.floor(periodic), 35);
  }
  const dartMax = Number(import.meta.env.VITE_DART_FETCH_MAX_PAGES);
  if (Number.isFinite(dartMax) && dartMax >= 1) {
    return Math.min(Math.floor(dartMax), 35);
  }
  return 25;
}

/**
 * Open DART — 국내기업 실적발표(거래소 공정공시 I002 중 «영업(잠정)실적» 계열)
 * 공모주(list C001)와 별도 플래그. 시장 구분 태그는 market:'KR'.
 *
 * @param {boolean} enabled
 * @param {{ start: Date, end: Date }|null} viewRange
 */
export function useDartPeriodicReports(enabled, viewRange, lang = 'ko') {
  const isEn = lang === 'en';
  const [rawEvents, setRawEvents] = useState([]);
  const [loading, setLoading] = useState(false);
  const [fetchError, setFetchError] = useState(null);

  const fetchAll = useCallback(async () => {
    const { keyPresent } = buildDartListQuery(
      viewRange?.start || new Date(),
      viewRange?.end || new Date(),
    );
    if (!keyPresent) {
      setRawEvents([]);
      setFetchError(isEn
        ? 'DART API key is missing. Set VITE_DART_CRTFC_KEY in the build environment.'
        : 'DART API 인증키가 없습니다. VITE_DART_CRTFC_KEY 를 .env 에 넣어 주세요.');
      return;
    }
    if (!viewRange?.start || !viewRange?.end) {
      setRawEvents([]);
      setFetchError(null);
      return;
    }

    setLoading(true);
    setFetchError(null);
    try {
      const ymd = getMonthRangeYmd8(viewRange.start, viewRange.end);
      const maxPages = periodicMaxPages();
      const errors = [];

      const settled = await Promise.all(
        STREAMS.map(async (spec) => {
          const { items, error } = await cachedAsync(
            `dart:periodic:${spec.key}:${ymd.bgn_de}:${ymd.end_de}:${maxPages}`,
            DART_REPORT_CACHE_MS,
            () => fetchDartListAllPages(
              dartListPath(),
              ymd,
              maxPages,
              fetch,
              { pblntf_ty: spec.pblntf_ty, pblntf_detail_ty: spec.pblntf_detail_ty },
            ),
            { shouldCache: (r) => !r?.error },
          );
          if (error) {
            errors.push(`${isEn ? 'Earnings' : spec.kindLabel}: ${error}`);
            return [];
          }
          const rows = spec.filterRow ? items.filter(spec.filterRow) : items;
          return rows
            .map((row, i) => mapDartReportRowToCalendarEvent(row, i, { kindLabel: spec.kindLabel }))
            .filter(Boolean);
        }),
      );

      const merged = settled.flat();
      const seen = new Set();
      const deduped = merged.filter((ev) => {
        if (seen.has(ev.id)) return false;
        seen.add(ev.id);
        return true;
      });
      /** 같은 날 같은 회사에 연결·별도 공시가 함께 오면 한 건으로 합친다(연결재무제표기준 우선) */
      const byCorpDay = new Map();
      for (const ev of deduped) {
        const day = String(ev.starts_at || '').slice(0, 10);
        const corp = ev._dartRaw?.stock_code || ev.title;
        const key = `${day}|${corp}`;
        const prev = byCorpDay.get(key);
        if (!prev) {
          byCorpDay.set(key, ev);
        } else if (!String(prev._dartRaw?.report_nm || '').includes('연결') && String(ev._dartRaw?.report_nm || '').includes('연결')) {
          byCorpDay.set(key, ev);
        }
      }

      setRawEvents([...byCorpDay.values()]);
      if (errors.length === STREAMS.length) {
        setFetchError(errors.join(' · '));
      } else if (errors.length > 0) {
        setFetchError(isEn ? `Partially loaded: ${errors.join(' · ')}` : `일부 구간만 불러왔습니다. ${errors.join(' · ')}`);
      }
    } catch (e) {
      const msg = e?.message || String(e);
      if (msg.toLowerCase().includes('network') || msg.toLowerCase().includes('failed') || msg.toLowerCase().includes('cors')) {
        setFetchError(isEn
          ? 'CORS (deploy): direct Open DART calls may be blocked. Check VITE_DART_OPENDART_ORIGIN (proxy URL) and VITE_DART_CRTFC_KEY.'
          : 'CORS(배포): opendart 직접 호출이 막혔을 수 있습니다. VITE_DART_OPENDART_ORIGIN(프록시 URL)과 VITE_DART_CRTFC_KEY 를 확인하세요.');
      } else {
        setFetchError(msg);
      }
      setRawEvents([]);
    } finally {
      setLoading(false);
    }
  }, [viewRange, isEn]);

  useEffect(() => {
    if (!enabled) {
      setRawEvents([]);
      setFetchError(null);
      return;
    }
    void fetchAll();
  }, [enabled, fetchAll]);

  const events = useMemo(() => {
    if (!enabled || !viewRange?.start || !viewRange?.end) return rawEvents;
    const s = viewRange.start.getTime();
    const e = viewRange.end.getTime();
    return rawEvents.filter((ev) => {
      const t = new Date(ev.starts_at).getTime();
      return t >= s - 86400000 && t <= e + 86400000;
    });
  }, [rawEvents, viewRange, enabled]);

  return { events, loading, error: enabled ? fetchError : null, refetch: fetchAll };
}
