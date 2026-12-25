import { useState, useEffect, useCallback, useMemo } from 'react';
import {
  dartListPath,
  fetchDartListAllPages,
  mapDartListItemToCalendarEvent,
  getMonthRangeYmd8,
  buildDartListQuery,
} from '../utils/opendartIpoApi';
import { cachedAsync } from '../utils/asyncCache';

/** 같은 구간(공모 공시 목록)을 짧은 시간 안에 다시 부를 때(월 이동 후 복귀·datesSet 중복) 재사용 */
const DART_LIST_CACHE_MS = 10 * 60 * 1000;

/**
 * Open DART 공시(공모·지분증권 C001 등) → 캘린더 이벤트
 * @param {boolean} enabled
 * @param {{ start: Date, end: Date }|null} viewRange
 */
export function useDartIpoEvents(enabled, viewRange, lang = 'ko') {
  const isEn = lang === 'en';
  const [rawEvents, setRawEvents] = useState([]);
  const [loading, setLoading] = useState(false);
  const [fetchError, setFetchError] = useState(null);

  const fetchList = useCallback(async () => {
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
      const dartMaxPages = Number(import.meta.env.VITE_DART_FETCH_MAX_PAGES);
      const maxPages = Number.isFinite(dartMaxPages) && dartMaxPages >= 1
        ? Math.min(Math.floor(dartMaxPages), 35)
        : 25;
      const { items, error } = await cachedAsync(
        `dart:ipo:${ymd.bgn_de}:${ymd.end_de}:${maxPages}`,
        DART_LIST_CACHE_MS,
        () => fetchDartListAllPages(dartListPath(), ymd, maxPages),
        { shouldCache: (r) => !r?.error },
      );
      if (error) {
        setFetchError(error);
        setRawEvents([]);
        return;
      }
      const seen = new Set();
      const mapped = (items || [])
        .map((it, i) => mapDartListItemToCalendarEvent(it, i))
        .filter(Boolean)
        .filter((ev) => {
          if (seen.has(ev.id)) return false;
          seen.add(ev.id);
          return true;
        });
      setRawEvents(mapped);
    } catch (e) {
      const msg = e?.message || String(e);
      if (msg.toLowerCase().includes('network') || msg.toLowerCase().includes('failed') || msg.toLowerCase().includes('cors')) {
        setFetchError(isEn
          ? 'CORS (deploy): direct Open DART calls may be blocked. Deploy workers/opendart-proxy to Cloudflare and build with VITE_DART_OPENDART_ORIGIN (Worker URL, no trailing slash) + VITE_DART_CRTFC_KEY, then redeploy.'
          : 'CORS(배포): opendart 직접 호출이 막혔을 수 있습니다. workers/opendart-proxy 를 Cloudflare에 올리고, 빌드 시 VITE_DART_OPENDART_ORIGIN=Worker URL(끝/ 없이) + VITE_DART_CRTFC_KEY 를 넣은 뒤 다시 배포하세요. 로컬은 npm run dev.');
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
    void fetchList();
  }, [enabled, fetchList]);

  const events = useMemo(() => {
    if (!enabled || !viewRange?.start || !viewRange?.end) return rawEvents;
    const s = viewRange.start.getTime();
    const e = viewRange.end.getTime();
    return rawEvents.filter((ev) => {
      const t = new Date(ev.starts_at).getTime();
      return t >= s - 86400000 && t <= e + 86400000;
    });
  }, [rawEvents, viewRange, enabled]);

  return { events, loading, error: enabled ? fetchError : null, refetch: fetchList };
}
