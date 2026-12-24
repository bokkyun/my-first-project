import { useState, useEffect, useCallback, useMemo } from 'react';
import { supabase } from '../lib/supabase';
import { cachedAsync } from '../utils/asyncCache';
import { FOMC_MEETINGS, FOMC_CALENDAR_URL, fomcDecisionKst } from '../data/fomcSchedule';
import {
  ISM_TITLE_EN,
  ISM_SOURCE_LABEL_EN,
  FOMC_SOURCE_NAME_EN,
  FOMC_SOURCE_LABEL_EN,
  formatFomcMeetingDates,
  formatReleaseTitle,
  localizeFomcNote,
  localizeFredSeriesTitle,
} from '../i18n/eventLabels';

/** 캘린더에 노출할 FRED 시리즈(sync-fred-releases 가 적재한 series_id 와 일치해야 함) */
const TRACKED_FRED_SERIES = new Set([
  'PAYEMS', 'CPIAUCSL', 'M2SL', 'GDPC1', 'UNRATE',
  /** PPI: BLS Producer Price Index — Final Demand (동일 발표일에 SA/NSA 둘 다 있으면 SA만 표시) */
  'PPIFIS', 'PPIFID',
  /** PCE: BEA Personal Income and Outlays */
  'PCEPI',
]);
const US_MACRO_FLAG = '🇺🇸';
const FRED_SERIES_TITLES = {
  PAYEMS: '비농업고용 (NFP)',
  CPIAUCSL: 'CPI (소비자물가)',
  M2SL: 'M2 통화량',
  GDPC1: '실질 GDP (연율 환산)',
  UNRATE: '실업률',
  PPIFIS: 'PPI (생산자물가·최종수요)',
  PPIFID: 'PPI (생산자물가·최종수요, 비계절조정)',
  PCEPI: 'PCE (개인소비지출 물가)',
};
const ISM_PMI_URL = 'https://go.weareism.org/ism-manufacturing-pmi';

function toYmd(d) {
  if (!d) return '';
  const x = d instanceof Date ? d : new Date(d);
  if (Number.isNaN(x.getTime())) return '';
  const y = x.getFullYear();
  const m = String(x.getMonth() + 1).padStart(2, '0');
  const day = String(x.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function mapFredRowToCalendarEvent(row, lang = 'ko') {
  const koBaseTitle = FRED_SERIES_TITLES[row.series_id]
    || String(row.title || '').replace(/^미국\s+/u, '').trim();
  const normalizedRow = {
    ...row,
    title: lang === 'en'
      ? localizeFredSeriesTitle(row.series_id, koBaseTitle, lang)
      : koBaseTitle,
  };
  const ymd = row.release_date;
  const start = `${ymd}T00:00:00`;
  const endDt = new Date(`${ymd}T12:00:00`);
  endDt.setHours(23, 59, 59, 999);
  const title = formatReleaseTitle(normalizedRow.title, row.actual_value, lang);
  return {
    id: `fred-${row.id}`,
    title,
    starts_at: start,
    ends_at: endDt.toISOString(),
    is_all_day: true,
    color: '#6a1b9a',
    _external: 'fred',
    _fredRow: { ...normalizedRow, regionFlag: US_MACRO_FLAG },
    creator_id: '__fred__',
    event_visibility: [],
  };
}

function firstBusinessDay(year, monthIndex) {
  const d = new Date(year, monthIndex, 1, 12, 0, 0, 0);
  const day = d.getDay();
  if (day === 6) d.setDate(3);
  if (day === 0) d.setDate(2);
  return d;
}

function buildIsmPmiEvents(viewRange, lang = 'ko') {
  if (!viewRange?.start || !viewRange?.end) return [];
  const start = new Date(viewRange.start);
  start.setMonth(start.getMonth() - 1, 1);
  const end = new Date(viewRange.end);
  end.setMonth(end.getMonth() + 1, 1);

  const rows = [];
  for (
    let cursor = new Date(start.getFullYear(), start.getMonth(), 1);
    cursor <= end;
    cursor.setMonth(cursor.getMonth() + 1)
  ) {
    const releaseDate = firstBusinessDay(cursor.getFullYear(), cursor.getMonth());
    const ymd = toYmd(releaseDate);
    rows.push({
      id: `ism-pmi-${ymd}`,
      title: lang === 'en' ? ISM_TITLE_EN : 'ISM 제조업 PMI',
      release_date: ymd,
      status: 'scheduled',
      series_id: 'ISM_PMI',
      source_url: ISM_PMI_URL,
      source_label: lang === 'en' ? ISM_SOURCE_LABEL_EN : 'ISM 공식 PMI 자료',
      source_name: 'ISM',
    });
  }

  return rows.map((row) => mapFredRowToCalendarEvent(row, lang));
}

/**
 * FOMC 금리 결정 발표일 (정적 일정, src/data/fomcSchedule.js)
 * 발표는 회의 둘째 날 미 동부 오후 2시 → 한국 시간 다음 날 새벽(3시 또는 4시)이라 한국 날짜로 표시
 */
function buildFomcEvents(viewRange, lang = 'ko') {
  if (!viewRange?.start || !viewRange?.end) return [];
  const pad = (d, days) => {
    const x = new Date(d);
    x.setDate(x.getDate() + days);
    return toYmd(x);
  };
  const from = pad(viewRange.start, -3);
  const to = pad(viewRange.end, 5);
  const today = toYmd(new Date());

  return FOMC_MEETINGS
    .map((m) => ({ ...m, ...fomcDecisionKst(m.end) }))
    .filter((m) => m.kstYmd >= from && m.kstYmd <= to)
    .map((m) => {
      const baseTitle = m.sep
        ? (lang === 'en' ? 'FOMC Rate Decision · Dot Plot' : 'FOMC 금리 결정 · 점도표')
        : (lang === 'en' ? 'FOMC Rate Decision' : 'FOMC 금리 결정');
      const titleWithTime = lang === 'en' ? baseTitle : `${baseTitle} (새벽 ${m.kstHour}시)`;
      const event = mapFredRowToCalendarEvent({
        id: `fomc-${m.end}`,
        title: titleWithTime,
        release_date: m.kstYmd,
        status: m.kstYmd <= today ? 'released' : 'scheduled',
        series_id: 'FOMC',
        source_url: FOMC_CALENDAR_URL,
        source_label: lang === 'en' ? FOMC_SOURCE_LABEL_EN : 'FOMC 회의 일정 (연준)',
        source_name: lang === 'en' ? FOMC_SOURCE_NAME_EN : '미국 연방준비제도 (FOMC)',
        meeting_dates: formatFomcMeetingDates(m.start, m.end, m.sep, lang),
        meeting_note: localizeFomcNote(m.note || null, lang),
      });
      return { ...event, title: event._fredRow.title, color: '#c62828' };
    });
}

/**
 * Supabase fred_economic_releases → 캘린더 이벤트
 * 데이터 적재: Edge Function sync-fred-releases (FRED API)
 * @param {boolean} enabled
 * @param {{ start: Date, end: Date }|null} viewRange
 * @param {string|null} userId — 비로그인 시 조회 안 함(RLS)
 */
export function useFredEconomicEvents(enabled, viewRange, userId, lang = 'ko') {
  const [rawRows, setRawRows] = useState([]);
  const [loading, setLoading] = useState(false);
  const [fetchError, setFetchError] = useState(null);

  const fetchRows = useCallback(async () => {
    if (!userId || !viewRange?.start || !viewRange?.end) {
      setRawRows([]);
      setFetchError(null);
      return;
    }
    setLoading(true);
    setFetchError(null);
    try {
      const pad = (d, days) => {
        const x = new Date(d);
        x.setDate(x.getDate() + days);
        return toYmd(x);
      };
      const from = pad(viewRange.start, -3);
      const to = pad(viewRange.end, 5);
      /** 같은 구간을 연속으로 다시 불러도(월 이동 복귀·datesSet 중복) 네트워크 호출 1번만 — 60초 메모리 캐시 + in-flight 공유 */
      const { data, error } = await cachedAsync(
        `fred-economic-releases:${from}:${to}`,
        60 * 1000,
        () => supabase
          .from('fred_economic_releases')
          .select('*')
          .gte('release_date', from)
          .lte('release_date', to)
          .order('release_date', { ascending: true }),
        { shouldCache: (r) => !r?.error },
      );
      if (error) {
        const code = error.code || '';
        const hint = code === 'PGRST116' || error.message?.includes('does not exist')
          ? ' Supabase에 마이그레이션(supabase/migrations/…fred…) 적용 여부를 확인하세요.'
          : '';
        setFetchError(`${error.message || String(error)}${hint}`);
        setRawRows([]);
        return;
      }
      setRawRows(data || []);
    } catch (e) {
      setFetchError(e?.message || String(e));
      setRawRows([]);
    } finally {
      setLoading(false);
    }
  }, [userId, viewRange]);

  useEffect(() => {
    if (!enabled || !userId) {
      setRawRows([]);
      setFetchError(null);
      return;
    }
    void fetchRows();
  }, [enabled, userId, fetchRows]);

  const events = useMemo(() => {
    if (!enabled) return [];
    const filtered = (rawRows || []).filter((row) => TRACKED_FRED_SERIES.has(row.series_id));
    const ppiSaDates = new Set(
      filtered.filter((r) => r.series_id === 'PPIFIS').map((r) => r.release_date),
    );
    const deduped = filtered.filter((row) => {
      if (row.series_id === 'PPIFID' && ppiSaDates.has(row.release_date)) return false;
      return true;
    });
    const fredEvents = deduped.map((row) => mapFredRowToCalendarEvent(row, lang));
    return [
      ...fredEvents,
      ...buildIsmPmiEvents(viewRange, lang),
      ...buildFomcEvents(viewRange, lang),
    ];
  }, [rawRows, enabled, viewRange, lang]);

  const syncFromFred = useCallback(async () => {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) return { error: new Error('로그인이 필요합니다.') };
    const { data, error } = await supabase.functions.invoke('sync-fred-releases', { body: {} });
    if (error) return { error };
    if (data && typeof data === 'object' && data.error) {
      return { error: new Error(String(data.error)) };
    }
    await fetchRows();
    return { data };
  }, [fetchRows]);

  return {
    events,
    loading,
    error: enabled ? fetchError : null,
    refetch: fetchRows,
    syncFromFred,
  };
}
