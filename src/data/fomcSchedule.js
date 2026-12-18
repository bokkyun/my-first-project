/**
 * FOMC(연방공개시장위원회) 정례회의 일정 — 정적 데이터
 *
 * FOMC는 일정 조회용 공식 API가 없어서, 연준이 미리 공개하는 일정을 여기에 직접 넣습니다.
 * 출처: https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm (2026-12-17 확인)
 *
 * 갱신 방법: 연준은 보통 매년 여름~가을에 다음 해 일정을 발표합니다.
 *   위 페이지에서 새 연도 일정을 확인한 뒤 아래 배열 끝에 추가하세요.
 *   (각 일정은 직전 회의에서 확정되기 전까지는 잠정 일정입니다.)
 *
 * start / end: 미국 현지 날짜(회의 첫날·둘째날)
 * sep: 경제전망(SEP, 점도표) 발표 동반 여부 — 연준 페이지의 * 표시
 * note: 연준 페이지에 적힌 별도 표기
 */
export const FOMC_MEETINGS = [
  { start: '2025-01-28', end: '2025-01-29', sep: false },
  { start: '2025-03-18', end: '2025-03-19', sep: true },
  { start: '2025-05-06', end: '2025-05-07', sep: false },
  { start: '2025-06-17', end: '2025-06-18', sep: true },
  { start: '2025-07-29', end: '2025-07-30', sep: false },
  { start: '2025-09-16', end: '2025-09-17', sep: true },
  { start: '2025-10-28', end: '2025-10-29', sep: false },
  { start: '2025-12-09', end: '2025-12-10', sep: true },

  { start: '2026-01-27', end: '2026-01-28', sep: false },
  { start: '2026-03-17', end: '2026-03-18', sep: true },
  { start: '2026-04-28', end: '2026-04-29', sep: false },
  { start: '2026-06-16', end: '2026-06-17', sep: true },
  { start: '2026-07-28', end: '2026-07-29', sep: false },
  { start: '2026-09-15', end: '2026-09-16', sep: true },
  { start: '2026-10-27', end: '2026-10-28', sep: false },
  { start: '2026-12-08', end: '2026-12-09', sep: true },

  { start: '2027-01-26', end: '2027-01-27', sep: false },
  { start: '2027-03-16', end: '2027-03-17', sep: true },
  { start: '2027-04-27', end: '2027-04-28', sep: false },
  { start: '2027-06-08', end: '2027-06-09', sep: true },
  { start: '2027-07-27', end: '2027-07-28', sep: false },
  { start: '2027-09-14', end: '2027-09-15', sep: true },
  { start: '2027-10-26', end: '2027-10-27', sep: false, note: '통화정책 전략 회의 (Monetary Policy Strategy Meeting)' },
  { start: '2027-11-16', end: '2027-11-17', sep: true },

  /** 2028년은 1월 회의만 발표됨 — 나머지는 연준 발표 후 추가 */
  { start: '2028-01-25', end: '2028-01-26', sep: false },
];

export const FOMC_CALENDAR_URL = 'https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm';

/** 미국 서머타임(EDT) 여부: 3월 둘째 일요일 ~ 11월 첫째 일요일 */
function isUsDaylightTime(year, monthIndex, day) {
  const nthSunday = (m, n) => {
    const first = new Date(Date.UTC(year, m, 1)).getUTCDay();
    return 1 + ((7 - first) % 7) + (n - 1) * 7;
  };
  const dstStart = nthSunday(2, 2); // 3월 둘째 일요일
  const dstEnd = nthSunday(10, 1); // 11월 첫째 일요일
  if (monthIndex < 2 || monthIndex > 10) return false;
  if (monthIndex > 2 && monthIndex < 10) return true;
  if (monthIndex === 2) return day >= dstStart;
  return day < dstEnd;
}

/**
 * 금리 결정 발표(둘째 날 미 동부 오후 2시)의 한국 시간
 * EDT(UTC-4) → 다음 날 03:00 KST, EST(UTC-5) → 다음 날 04:00 KST
 * @param {string} endYmd 회의 둘째 날 (미국 날짜)
 * @returns {{ kstYmd: string, kstHour: number }}
 */
export function fomcDecisionKst(endYmd) {
  const [y, m, d] = endYmd.split('-').map(Number);
  const offsetHours = isUsDaylightTime(y, m - 1, d) ? 4 : 5;
  const utc = new Date(Date.UTC(y, m - 1, d, 14 + offsetHours, 0, 0));
  const kst = new Date(utc.getTime() + 9 * 60 * 60 * 1000);
  const kstYmd = `${kst.getUTCFullYear()}-${String(kst.getUTCMonth() + 1).padStart(2, '0')}-${String(kst.getUTCDate()).padStart(2, '0')}`;
  return { kstYmd, kstHour: kst.getUTCHours() };
}
