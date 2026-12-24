/**
 * 미국 기업 실적발표(US Earnings Calendar) — Cloudflare Pages Function `/api/us-earnings` 연동 도우미
 *
 * · 원천 데이터: Nasdaq Earnings Calendar API (1순위) / Alpha Vantage (폴백) — 함수가 대신 호출
 * · 응답 이벤트: { date, symbol, name, time: 'BMO'|'AMC'|null, epsForecast, ... , source }
 */

/** 표시 범위(start~end, 양 끝 포함)에 걸친 'YYYY-MM' 목록 */
export function listMonthsInRange(start, end) {
  if (!(start instanceof Date) || !(end instanceof Date)) return [];
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return [];
  if (start > end) return listMonthsInRange(end, start);
  const out = [];
  let y = start.getFullYear();
  let m = start.getMonth();
  const lastY = end.getFullYear();
  const lastM = end.getMonth();
  let guard = 0;
  while ((y < lastY || (y === lastY && m <= lastM)) && guard < 36) {
    out.push(`${y}-${String(m + 1).padStart(2, '0')}`);
    m += 1;
    if (m > 11) {
      m = 0;
      y += 1;
    }
    guard += 1;
  }
  return out;
}

export function usEarningsMonthUrl(month) {
  return `/api/us-earnings?month=${encodeURIComponent(month)}`;
}

/** '2027-01-27' → '2027-01-27T00:00:00' (로컬 날짜, DART 실적 이벤트와 동일한 형식) */
function dateToIsoStart(ymd) {
  const s = String(ymd || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  return `${s}T00:00:00`;
}

/**
 * `/api/us-earnings` 의 events 행 → 캘린더 이벤트
 * @param {object} row
 * @returns {object|null}
 */
export function mapUsEarningsRowToCalendarEvent(row) {
  if (!row || typeof row !== 'object') return null;
  const date = String(row.date || '').slice(0, 10);
  const starts = dateToIsoStart(date);
  const symbol = String(row.symbol || '').trim();
  if (!starts || !symbol) return null;
  const name = String(row.name || symbol).trim();
  const idSym = symbol.replace(/[^A-Za-z0-9-]/g, '_');

  return {
    id: `us-earnings-${idSym}-${date}`.slice(0, 90),
    title: `${name} (${symbol})`,
    starts_at: starts,
    ends_at: `${date}T23:59:59`,
    is_all_day: true,
    color: '#0277bd',
    market: 'US',
    _external: 'us-earnings',
    _earningsRow: { ...row, market: 'US' },
    creator_id: null,
    creatorNickname: null,
  };
}

/** 시가총액 표기: $3.41T / $817B / $22.4B */
export function formatUsdCompact(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return null;
  if (n >= 1e12) return `$${(n / 1e12).toFixed(2)}T`;
  if (n >= 1e9) return `$${(n / 1e9).toFixed(n >= 1e11 ? 0 : 1)}B`;
  if (n >= 1e6) return `$${(n / 1e6).toFixed(0)}M`;
  return `$${n.toLocaleString('en-US')}`;
}

/** EPS 예상치 표기: 2.74 → $2.74, -0.47 → -$0.47 */
export function formatUsdSigned(value) {
  if (value == null || value === '') return null;
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  const abs = Math.abs(n).toFixed(2);
  return n < 0 ? `-$${abs}` : `$${abs}`;
}
