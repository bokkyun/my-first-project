import {
  BOK_RATE_DATES, BOK_RATE_URL, KRX_HOLIDAYS, KRX_HOLIDAY_URL, KR_EXPIRIES,
  NYSE_HOLIDAY_URL, US_EARLY_CLOSES, US_EXPIRIES, US_HOLIDAYS,
} from '../data/marketSchedule';

const COLORS = { rate: '#c62828', holiday: '#546e7a', expiry: '#8d6e00' };

function make(kind, id, ymd, title, desc, sourceName, sourceUrl) {
  const row = {
    id: `market-${id}-${ymd}`, title, release_date: ymd, description: desc,
    source_name: sourceName, source_url: sourceUrl,
  };
  return {
    id: row.id,
    title,
    starts_at: `${ymd}T00:00:00`,
    ends_at: `${ymd}T23:59:59`,
    is_all_day: true,
    color: COLORS[kind],
    creator_id: '__market__',
    event_visibility: [],
    _external: 'market',
    _marketKind: kind,
    _fredRow: row,
  };
}

/** 금통위·휴장일·만기일 전체 일정(정적 데이터라 기간과 무관하게 한 번만 만든다) */
export function buildMarketEvents(lang = 'ko') {
  const t = (ko, en) => (lang === 'en' ? en : ko);
  const krx = t('한국거래소', 'Korea Exchange');
  return [
    ...BOK_RATE_DATES.map((d) => make('rate', 'bok', d,
      t('🇰🇷 한국은행 기준금리 결정', '🇰🇷 BOK Rate Decision'),
      t('금융통화위원회 통화정책방향 결정회의. 결과는 보통 오전 10시 전후에 나옵니다.',
        'Bank of Korea monetary policy meeting. The decision usually comes out around 10 a.m. KST.'),
      t('한국은행', 'Bank of Korea'), BOK_RATE_URL)),
    ...KRX_HOLIDAYS.map(([d, ko, en]) => make('holiday', 'kr-holiday', d,
      t(`🇰🇷 한국 증시 휴장 · ${ko}`, `🇰🇷 KR market closed · ${en}`),
      t('코스피·코스닥 시장이 열리지 않습니다. 임시공휴일이 생기면 바뀔 수 있습니다.',
        'KOSPI and KOSDAQ are closed. Dates can change if a temporary holiday is declared.'),
      krx, KRX_HOLIDAY_URL)),
    ...US_HOLIDAYS.map(([d, ko, en]) => make('holiday', 'us-holiday', d,
      t(`🇺🇸 미국 증시 휴장 · ${ko}`, `🇺🇸 US market closed · ${en}`),
      t('뉴욕증권거래소가 열리지 않습니다. 미국 날짜 기준입니다.', 'NYSE is closed. US date.'),
      'NYSE', NYSE_HOLIDAY_URL)),
    ...US_EARLY_CLOSES.map(([d, ko, en]) => make('holiday', 'us-early', d,
      t(`🇺🇸 미국 증시 조기 폐장 · ${ko}`, `🇺🇸 US early close · ${en}`),
      t('현지 오후 1시(한국 시간 다음 날 새벽 3시)에 마감합니다. 미국 날짜 기준입니다.',
        'Markets close at 1 p.m. ET (3 a.m. KST the next day). US date.'),
      'NYSE', NYSE_HOLIDAY_URL)),
    ...KR_EXPIRIES.map(({ ymd, quarterly }) => make('expiry', 'kr-expiry', ymd,
      quarterly
        ? t('🇰🇷 선물·옵션 동시만기일', '🇰🇷 KR Futures & Options Expiry')
        : t('🇰🇷 옵션 만기일', '🇰🇷 KR Options Expiry'),
      t('매월 둘째 목요일(휴장일이면 직전 거래일)로 계산한 날짜입니다. 장 마감 무렵 변동이 커질 수 있습니다.',
        'Calculated as the second Thursday, or the prior trading day if closed. Volatility can rise near the close.'),
      krx, KRX_HOLIDAY_URL)),
    ...US_EXPIRIES.map(({ ymd, quarterly }) => make('expiry', 'us-expiry', ymd,
      quarterly
        ? t('🇺🇸 선물·옵션 동시만기일', '🇺🇸 US Futures & Options Expiry')
        : t('🇺🇸 옵션 만기일', '🇺🇸 US Options Expiry'),
      t('매월 셋째 금요일(휴장일이면 직전 거래일)로 계산한 날짜입니다. 미국 날짜 기준입니다.',
        'Calculated as the third Friday, or the prior trading day if closed. US date.'),
      'NYSE', NYSE_HOLIDAY_URL)),
  ];
}
