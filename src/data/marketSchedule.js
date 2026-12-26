/**
 * 한국은행 금통위 · 증시 휴장일 · 선물·옵션 만기일 — 정적 데이터
 *
 * 갱신 방법 (매년 11~12월, 다음 해 일정을 아래 표에 추가)
 *   - 금통위: 한국은행이 10월 말에 다음 해 일정을 의결
 *   - 한국 휴장일: 한국거래소 휴장일 조회
 *   - 미국 휴장일: NYSE Holidays & Trading Hours
 *   만기일은 휴장일 표를 이용해 자동으로 계산한다(휴장일 표가 있는 해만).
 */
export const BOK_RATE_URL = 'https://www.bok.or.kr/portal/singl/crncyPolicyDrcMtg/listYear.do?mtgSe=A&menuNo=200755';
export const KRX_HOLIDAY_URL = 'https://open.krx.co.kr/contents/MKD/01/0110/01100305/MKD01100305.jsp';
export const NYSE_HOLIDAY_URL = 'https://www.nyse.com/markets/hours-calendars';

/** 통화정책방향 결정회의 (2026: 한국은행 홈페이지, 2027: 2026-10-29 금통위 의결 보도 — 2026-12-26 확인) */
export const BOK_RATE_DATES = [
  '2026-01-15', '2026-02-26', '2026-04-10', '2026-05-28', '2026-07-16', '2026-08-27', '2026-10-22', '2026-11-26',
  '2027-01-14', '2027-02-25', '2027-04-09', '2027-05-27', '2027-07-15', '2027-08-26', '2027-10-15', '2027-11-25',
];

/** 한국거래소 휴장일 [날짜, 이름, 영문] (2026-12-26 확인) */
export const KRX_HOLIDAYS = [
  ['2026-01-01', '신정', "New Year's Day"],
  ['2026-02-16', '설날', 'Lunar New Year'],
  ['2026-02-17', '설날', 'Lunar New Year'],
  ['2026-02-18', '설날', 'Lunar New Year'],
  ['2026-03-02', '삼일절 대체휴일', 'Independence Movement Day (observed)'],
  ['2026-05-01', '근로자의날', 'Labor Day'],
  ['2026-05-05', '어린이날', "Children's Day"],
  ['2026-05-25', '석가탄신일 대체휴일', "Buddha's Birthday (observed)"],
  ['2026-06-03', '임시공휴일', 'Temporary holiday'],
  ['2026-07-17', '제헌절', 'Constitution Day'],
  ['2026-08-17', '광복절 대체휴일', 'Liberation Day (observed)'],
  ['2026-09-24', '추석', 'Chuseok'],
  ['2026-09-25', '추석', 'Chuseok'],
  ['2026-10-05', '개천절 대체휴일', 'National Foundation Day (observed)'],
  ['2026-10-09', '한글날', 'Hangul Day'],
  ['2026-12-25', '성탄절', 'Christmas Day'],
  ['2026-12-31', '연말휴장일', 'Year-end closing'],

  ['2027-01-01', '신정', "New Year's Day"],
  ['2027-02-08', '설날', 'Lunar New Year'],
  ['2027-02-09', '설날 대체휴일', 'Lunar New Year (observed)'],
  ['2027-03-01', '삼일절', 'Independence Movement Day'],
  ['2027-05-03', '노동절 대체휴일', 'Labor Day (observed)'],
  ['2027-05-05', '어린이날', "Children's Day"],
  ['2027-05-13', '석가탄신일', "Buddha's Birthday"],
  ['2027-07-19', '제헌절 대체휴일', 'Constitution Day (observed)'],
  ['2027-08-16', '광복절 대체휴일', 'Liberation Day (observed)'],
  ['2027-09-14', '추석', 'Chuseok'],
  ['2027-09-15', '추석', 'Chuseok'],
  ['2027-09-16', '추석', 'Chuseok'],
  ['2027-10-04', '개천절 대체휴일', 'National Foundation Day (observed)'],
  ['2027-10-11', '한글날 대체휴일', 'Hangul Day (observed)'],
  ['2027-12-27', '성탄절 대체휴일', 'Christmas Day (observed)'],
  ['2027-12-31', '연말휴장일', 'Year-end closing'],
];

/** 미국 증시(NYSE) 휴장일 — 미국 날짜 (2026-12-26 확인) */
export const US_HOLIDAYS = [
  ['2026-01-01', '새해 첫날', "New Year's Day"],
  ['2026-01-19', '마틴 루서 킹 데이', 'Martin Luther King Jr. Day'],
  ['2026-02-16', '워싱턴 탄생일', "Washington's Birthday"],
  ['2026-04-03', '성금요일', 'Good Friday'],
  ['2026-05-25', '메모리얼 데이', 'Memorial Day'],
  ['2026-06-19', '준틴스', 'Juneteenth'],
  ['2026-07-03', '독립기념일 대체휴일', 'Independence Day (observed)'],
  ['2026-09-07', '노동절', 'Labor Day'],
  ['2026-11-26', '추수감사절', 'Thanksgiving Day'],
  ['2026-12-25', '성탄절', 'Christmas Day'],

  ['2027-01-01', '새해 첫날', "New Year's Day"],
  ['2027-01-18', '마틴 루서 킹 데이', 'Martin Luther King Jr. Day'],
  ['2027-02-15', '워싱턴 탄생일', "Washington's Birthday"],
  ['2027-03-26', '성금요일', 'Good Friday'],
  ['2027-05-31', '메모리얼 데이', 'Memorial Day'],
  ['2027-06-18', '준틴스 대체휴일', 'Juneteenth (observed)'],
  ['2027-07-05', '독립기념일 대체휴일', 'Independence Day (observed)'],
  ['2027-09-06', '노동절', 'Labor Day'],
  ['2027-11-25', '추수감사절', 'Thanksgiving Day'],
  ['2027-12-24', '성탄절 대체휴일', 'Christmas Day (observed)'],
];

/** 미국 조기 폐장 (현지 오후 1시 = 한국 다음 날 새벽 3시, 아래 날짜는 모두 겨울 시간) */
export const US_EARLY_CLOSES = [
  ['2026-11-27', '추수감사절 다음 날', 'Day after Thanksgiving'],
  ['2026-12-24', '성탄절 전날', 'Christmas Eve'],
  ['2027-11-26', '추수감사절 다음 날', 'Day after Thanksgiving'],
];

const pad = (n) => String(n).padStart(2, '0');

/** 매월 n번째 요일(0=일). 휴장일이면 직전 거래일로 앞당긴다. */
function monthlyExpiry(year, month, weekday, nth, holidays) {
  const first = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  const d = new Date(Date.UTC(year, month - 1, 1 + ((weekday - first + 7) % 7) + (nth - 1) * 7));
  const ymd = () => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  while (holidays.has(ymd()) || d.getUTCDay() === 0 || d.getUTCDay() === 6) d.setUTCDate(d.getUTCDate() - 1);
  return ymd();
}

/** @returns {{ ymd: string, quarterly: boolean }[]} */
function buildExpiries(holidayRows, weekday, nth) {
  const holidays = new Set(holidayRows.map(([ymd]) => ymd));
  const years = [...new Set(holidayRows.map(([ymd]) => Number(ymd.slice(0, 4))))];
  return years.flatMap((y) => Array.from({ length: 12 }, (_, i) => ({
    ymd: monthlyExpiry(y, i + 1, weekday, nth, holidays),
    quarterly: (i + 1) % 3 === 0,
  })));
}

/** 한국: 둘째 목요일 / 미국: 셋째 금요일 */
export const KR_EXPIRIES = buildExpiries(KRX_HOLIDAYS, 4, 2);
export const US_EXPIRIES = buildExpiries(US_HOLIDAYS, 5, 3);
