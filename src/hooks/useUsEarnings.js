import { useState, useEffect, useCallback, useMemo } from 'react';
import {
  listMonthsInRange,
  usEarningsMonthUrl,
  mapUsEarningsRowToCalendarEvent,
} from '../utils/usEarningsApi';

/** 같은 세션에서 월 단위 응답을 재사용 (월 이동 시 재요청 방지) */
const monthCache = new Map();
const MONTH_CACHE_MS = 30 * 60 * 1000;

async function fetchUsEarningsMonth(month) {
  const cached = monthCache.get(month);
  if (cached && Date.now() - cached.at < MONTH_CACHE_MS) return cached;
  const res = await fetch(usEarningsMonthUrl(month), { method: 'GET' });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.ok === false) {
    throw new Error(json.error || `HTTP ${res.status}`);
  }
  const events = (Array.isArray(json.events) ? json.events : [])
    .map(mapUsEarningsRowToCalendarEvent)
    .filter(Boolean);
  const entry = { at: Date.now(), events };
  monthCache.set(month, entry);
  return entry;
}

/**
 * 미국 기업 실적발표 일정 — `/api/us-earnings?month=YYYY-MM` (Cloudflare Pages Function)
 * 표시 중인 기간에 걸친 월을 각각 불러와 합칩니다.
 *
 * @param {boolean} enabled
 * @param {{ start: Date, end: Date }|null} viewRange
 */
export function useUsEarnings(enabled, viewRange) {
  const [rawEvents, setRawEvents] = useState([]);
  const [loading, setLoading] = useState(false);
  const [fetchError, setFetchError] = useState(null);

  const months = useMemo(
    () => listMonthsInRange(viewRange?.start, viewRange?.end),
    [viewRange],
  );
  const monthsKey = months.join(',');

  const load = useCallback(async () => {
    if (!monthsKey) {
      setRawEvents([]);
      setFetchError(null);
      return;
    }
    const monthList = monthsKey.split(',');
    setLoading(true);
    setFetchError(null);
    const settled = await Promise.allSettled(monthList.map((m) => fetchUsEarningsMonth(m)));
    const merged = [];
    const errors = [];
    settled.forEach((r) => {
      if (r.status === 'fulfilled') merged.push(...r.value.events);
      else errors.push(r.reason?.message || String(r.reason));
    });
    const seen = new Set();
    const deduped = merged.filter((ev) => {
      if (seen.has(ev.id)) return false;
      seen.add(ev.id);
      return true;
    });
    setRawEvents(deduped);
    setFetchError(errors.length ? errors.join(' · ') : null);
    setLoading(false);
  }, [monthsKey]);

  useEffect(() => {
    if (!enabled) return;
    void load();
  }, [enabled, load]);

  const events = useMemo(() => {
    if (!enabled) return [];
    if (!viewRange?.start || !viewRange?.end) return rawEvents;
    const s = viewRange.start.getTime();
    const e = viewRange.end.getTime();
    return rawEvents.filter((ev) => {
      const t = new Date(ev.starts_at).getTime();
      return t >= s - 86400000 && t <= e + 86400000;
    });
  }, [rawEvents, viewRange, enabled]);

  return { events, loading: enabled && loading, error: enabled ? fetchError : null, refetch: load };
}

export default useUsEarnings;
