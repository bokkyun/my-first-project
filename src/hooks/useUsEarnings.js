import { useState, useEffect, useCallback, useMemo } from 'react';
import {
  listMonthsInRange,
  usEarningsMonthUrl,
  mapUsEarningsRowToCalendarEvent,
} from '../utils/usEarningsApi';

/** 같은 세션에서 월 단위 응답을 재사용 (월 이동 시 재요청 방지) */
const monthCache = new Map();
const MONTH_CACHE_MS = 30 * 60 * 1000;

/**
 * 과거 월 아카이브(정적) — 공개 데이터원(Nasdaq)이 Cloudflare 에서 막혀 있거나
 * Alpha Vantage(3개월 전망) 범위 밖인 지난 달 실적을 보충한다.
 *   /data/us-earnings-archive.json → { months: ['2026-12'], events: [...] }
 */
let archivePromise = null;
function loadArchive() {
  if (!archivePromise) {
    archivePromise = fetch('/data/us-earnings-archive.json', { method: 'GET' })
      .then((r) => (r.ok ? r.json() : { events: [] }))
      .then((j) => (Array.isArray(j.events) ? j.events : [])
        .map(mapUsEarningsRowToCalendarEvent)
        .filter(Boolean))
      .catch(() => []);
  }
  return archivePromise;
}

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
    const [settled, archive] = await Promise.all([
      Promise.allSettled(monthList.map((m) => fetchUsEarningsMonth(m))),
      loadArchive(),
    ]);
    const merged = [];
    const errors = [];
    /** 아카이브에 있는 달은 아카이브(Nasdaq 원본 스냅샷)를 우선 — API(Alpha Vantage)와 날짜가 어긋나 중복 표시되는 것 방지 */
    const archiveMonths = new Set(archive.map((ev) => String(ev._earningsRow?.date || '').slice(0, 7)));
    const apiMonthByIndex = monthList;
    settled.forEach((r, i) => {
      const covered = archiveMonths.has(apiMonthByIndex[i]);
      if (r.status === 'fulfilled') {
        if (!covered) merged.push(...r.value.events);
      } else if (!covered) {
        errors.push(r.reason?.message || String(r.reason));
      }
    });
    if (archive.length > 0) {
      const wanted = new Set(monthList);
      merged.push(...archive.filter((ev) => wanted.has(String(ev._earningsRow?.date || '').slice(0, 7))));
    }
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
