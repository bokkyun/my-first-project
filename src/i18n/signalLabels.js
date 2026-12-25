/**
 * 시그널 코드·시그널명·카테고리의 영문 라벨 매핑
 *
 * DB 에 저장된 값(signal_type / signal_name / signal_category)은 한국어 원문 그대로 두고,
 * 영어 화면(lang === 'en')에서만 대표 시그널을 자연스러운 영문 라벨로 바꿔 보여준다.
 * 매핑이 없는 값은 원문을 그대로 반환한다.
 */

import { localizeKrCompanyName } from './krCompanies';

export const SIGNAL_TYPE_EN = {
  PRICE_ACTION_ENTRY_LONG: '🎯 Breakout Pullback (Entry Long)',
  MACD_GOLDEN_CROSS: 'MACD Golden Cross',
  MA_GOLDEN_CROSS: 'MA Golden Cross',
  PRICE_ABOVE_MA20: 'Break Above 20-Day MA',
  MA_ALIGNMENT: 'Bullish MA Alignment',
  RSI_OVERSOLD_EXIT: 'RSI Oversold Exit',
  RSI_50_CROSS: 'RSI 50 Cross',
  STOCH_GOLDEN_CROSS: 'Stochastic Golden Cross',
  CCI_MINUS100_CROSS: 'CCI Crosses Above -100',
  BOLL_LOWER_BOUNCE: 'Bollinger Lower Band Bounce',
  BOLL_SQUEEZE_BREAKOUT: 'Bollinger Band Breakout',
  BOLL_MIDLINE_RECOVERY: 'Bollinger Midline Recovery',
};

/** DB signal_name(한국어) → 영문 */
export const SIGNAL_NAME_EN = {
  '🎯 노란선돌파 눌림목': SIGNAL_TYPE_EN.PRICE_ACTION_ENTRY_LONG,
  '노란선돌파 눌림목': SIGNAL_TYPE_EN.PRICE_ACTION_ENTRY_LONG,
  '저항선 돌파 후 눌림목': SIGNAL_TYPE_EN.PRICE_ACTION_ENTRY_LONG,
  '저항선 돌파 후 눌림목 진입': SIGNAL_TYPE_EN.PRICE_ACTION_ENTRY_LONG,
  '프라이스액션 (눌림목)': SIGNAL_TYPE_EN.PRICE_ACTION_ENTRY_LONG,
  'MACD 골든크로스': SIGNAL_TYPE_EN.MACD_GOLDEN_CROSS,
  '이동평균 골든크로스': SIGNAL_TYPE_EN.MA_GOLDEN_CROSS,
  '20일선 돌파': SIGNAL_TYPE_EN.PRICE_ABOVE_MA20,
  '이동평균 정배열': SIGNAL_TYPE_EN.MA_ALIGNMENT,
  'RSI 과매도 탈출': SIGNAL_TYPE_EN.RSI_OVERSOLD_EXIT,
  'RSI 50선 돌파': SIGNAL_TYPE_EN.RSI_50_CROSS,
  '스토캐스틱 골든크로스': SIGNAL_TYPE_EN.STOCH_GOLDEN_CROSS,
  'CCI -100선 돌파': SIGNAL_TYPE_EN.CCI_MINUS100_CROSS,
  '볼린저 하단 반등': SIGNAL_TYPE_EN.BOLL_LOWER_BOUNCE,
  '볼린저 밴드 상향 돌파': SIGNAL_TYPE_EN.BOLL_SQUEEZE_BREAKOUT,
  '볼린저 중심선 회복': SIGNAL_TYPE_EN.BOLL_MIDLINE_RECOVERY,
};

export const SIGNAL_CATEGORY_EN = {
  프라이스액션: 'Price Action',
  추세: 'Trend',
  모멘텀: 'Momentum',
  볼린저: 'Bollinger',
  시그널: 'Signal',
  기타: 'Other',
};

/** signal_type(대문자 코드) 우선, 없으면 한국어 signal_name 으로 영문 라벨을 찾는다 */
export function localizeSignalName(value, lang = 'ko') {
  const raw = String(value ?? '').trim();
  if (!raw || lang !== 'en') return value;
  const upper = raw.toUpperCase();
  if (SIGNAL_TYPE_EN[upper]) return SIGNAL_TYPE_EN[upper];
  if (SIGNAL_NAME_EN[raw]) return SIGNAL_NAME_EN[raw];
  if (raw.includes('눌림목')) return SIGNAL_TYPE_EN.PRICE_ACTION_ENTRY_LONG;
  return value;
}

/** 시그널 행(signal_type·signal_name)에서 표시용 이름 선택 + 영문 매핑 */
export function localizeSignalRowName(row, lang = 'ko') {
  if (!row) return '';
  const typeEn = lang === 'en' ? SIGNAL_TYPE_EN[String(row.signal_type ?? '').trim().toUpperCase()] : null;
  if (typeEn) return typeEn;
  const name = row.signal_name || row.signal_type || '';
  return localizeSignalName(name, lang);
}

export function localizeSignalCategory(category, lang = 'ko') {
  const raw = String(category ?? '').trim();
  if (!raw || lang !== 'en') return category;
  return SIGNAL_CATEGORY_EN[raw] || category;
}

/** signal_type(코드)과 signal_name(한국어)을 함께 받아 영어에서는 매핑된 영문 라벨, 없으면 원문 이름을 돌려준다 */
export function localizeSignalItemName(signalType, signalName, lang = 'ko') {
  const name = String(signalName ?? '').trim();
  const type = String(signalType ?? '').trim();
  if (lang !== 'en') return name || type;
  const typeEn = SIGNAL_TYPE_EN[type.toUpperCase()];
  if (typeEn) return typeEn;
  if (name) {
    const nameEn = SIGNAL_NAME_EN[name] || (name.includes('눌림목') ? SIGNAL_TYPE_EN.PRICE_ACTION_ENTRY_LONG : null);
    if (nameEn) return nameEn;
    if (/[\uac00-\ud7a3]/.test(name)) {
      return type && !/[\uac00-\ud7a3]/.test(type) ? type : 'Signal';
    }
    return name;
  }
  return type;
}

const KR_RE = /[\uac00-\ud7a3]/;
const US_INDEX_NAME_EN = {
  SPY: 'S&P 500',
  QQQ: 'Nasdaq 100',
};

/**
 * 시그널 종목명을 영어 화면에서는 영문으로 표시한다.
 * - 이미 영문이면 그대로
 * - 코인(CRYPTO_*)은 마켓 코드에서 티커 추출(KRW-ETH → ETH)
 * - US 지수 ETF(SPY/QQQ)는 지수 영문명
 * - 국내 종목: 영문명 매핑이 있으면 `English Name (code)`, 없으면 종목코드
 * - 그 밖에 한글 종목명(QQQ '나스닥100' 등)은 종목 코드로 대체
 */
export function localizeSignalStockName(row, lang = 'ko') {
  const name = String(row?.name ?? '').trim();
  const code = String(row?.code ?? '').trim();
  if (lang !== 'en') return name || code;
  if (name && !KR_RE.test(name)) return name;
  const market = String(row?.market ?? '').trim();
  if (market.startsWith('CRYPTO_')) {
    const ticker = code.replace(/^KRW-/i, '') || market.slice('CRYPTO_'.length);
    return ticker || name;
  }
  const codeUpper = code.toUpperCase();
  if (US_INDEX_NAME_EN[codeUpper] && (market === 'SP500' || market === 'NASDAQ')) {
    return US_INDEX_NAME_EN[codeUpper];
  }
  if (market === 'KOSPI' || market === 'KOSDAQ' || /^\d{6}$/.test(code)) {
    return localizeKrCompanyName(name, code, 'en');
  }
  if (code) return code;
  return name && !KR_RE.test(name) ? name : '';
}

/** 시그널 이름이 이미 매핑됐는지 확인 (검색용 원문 유지 목적) */
export function hasEnglishSignalLabel(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return false;
  return Boolean(SIGNAL_TYPE_EN[raw.toUpperCase()] || SIGNAL_NAME_EN[raw]);
}
