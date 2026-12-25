/**
 * 거시 일정(FRED·ISM·FOMC·한국은행) 제목·출처·단위 라벨의 영문 변환
 *
 * DB·외부 API 원문(한국어)은 그대로 두고, 영어 화면(lang === 'en')에서만
 * 표시용 문자열을 영문으로 바꾼다. 알 수 없는 한국어 본문이 남으면
 * 안전한 영문 대체 라벨로 바꿔 영어 화면에 한글이 노출되지 않게 한다.
 */

const KR_RE = /[\uac00-\ud7a3]/;
const MONTHS_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function hasKorean(value) {
  return KR_RE.test(String(value ?? ''));
}

/* ── FRED 시리즈 ─────────────────────────────────────────────── */

export const FRED_SERIES_TITLES_EN = {
  PAYEMS: 'Nonfarm Payrolls (NFP)',
  CPIAUCSL: 'CPI (Consumer Price Index)',
  M2SL: 'M2 Money Supply',
  GDPC1: 'Real GDP (annualized)',
  UNRATE: 'Unemployment Rate',
  PPIFIS: 'PPI (Final Demand)',
  PPIFID: 'PPI (Final Demand, NSA)',
  PCEPI: 'PCE Price Index',
};

function translateFredTitleByKeyword(raw) {
  const s = String(raw || '');
  const prelim = s.includes('잠정');
  if (s.includes('비농업') || s.includes('NFP')) return FRED_SERIES_TITLES_EN.PAYEMS;
  if (s.includes('소비자물가') || s.includes('CPI')) return FRED_SERIES_TITLES_EN.CPIAUCSL;
  if (s.includes('M2')) return FRED_SERIES_TITLES_EN.M2SL;
  if (s.includes('GDP') || s.includes('국내총생산')) return FRED_SERIES_TITLES_EN.GDPC1;
  if (s.includes('실업률')) return FRED_SERIES_TITLES_EN.UNRATE;
  if (s.includes('생산자물가') || s.includes('PPI')) return prelim ? FRED_SERIES_TITLES_EN.PPIFID : FRED_SERIES_TITLES_EN.PPIFIS;
  if (s.includes('PCE') || s.includes('개인소비지출')) return FRED_SERIES_TITLES_EN.PCEPI;
  return null;
}

export function localizeFredSeriesTitle(seriesId, rawTitle, lang = 'ko') {
  const id = String(seriesId ?? '').trim().toUpperCase();
  if (lang !== 'en') return rawTitle;
  if (FRED_SERIES_TITLES_EN[id]) return FRED_SERIES_TITLES_EN[id];
  const translated = translateFredTitleByKeyword(rawTitle) || translateFredTitleByKeyword(id);
  if (translated) return translated;
  const cleaned = String(rawTitle ?? '').replace(/^미국\s+/u, '').trim();
  if (cleaned && !hasKorean(cleaned)) return cleaned;
  return id || 'US macro release';
}

export function formatReleaseTitle(baseTitle, actualValue, lang = 'ko') {
  const hasVal = actualValue != null && String(actualValue).trim() !== '';
  if (hasVal) return `${baseTitle}: ${actualValue}`;
  return lang === 'en' ? `${baseTitle} (scheduled)` : `${baseTitle} (발표예정)`;
}

/* ── ISM · FOMC ─────────────────────────────────────────────── */

export const ISM_TITLE_EN = 'ISM Manufacturing PMI';
export const ISM_SOURCE_LABEL_EN = 'ISM official PMI release';

export const FOMC_SOURCE_NAME_EN = 'US Federal Reserve (FOMC)';
export const FOMC_SOURCE_LABEL_EN = 'FOMC meeting calendar (Federal Reserve)';

export function formatFomcMeetingDates(start, end, sep, lang = 'ko') {
  const [, sm, sd] = String(start).split('-').map(Number);
  const [, em, ed] = String(end).split('-').map(Number);
  if (lang === 'en') {
    const range = sm === em
      ? `${MONTHS_EN[sm - 1]} ${sd}–${ed}`
      : `${MONTHS_EN[sm - 1]} ${sd} – ${MONTHS_EN[em - 1]} ${ed}`;
    return `US local ${range}${sep ? ' · Economic projections (SEP) included' : ''}`;
  }
  const range = sm === em ? `${sm}월 ${sd}~${ed}일` : `${sm}월 ${sd}일~${em}월 ${ed}일`;
  return `미국 현지 ${range}${sep ? ' · 경제전망(SEP) 발표 동반' : ''}`;
}

export function localizeFomcNote(note, lang = 'ko') {
  if (lang !== 'en' || !note) return note;
  const s = String(note);
  const m = s.match(/\(([^()]*[A-Za-z][^()]*)\)/);
  if (m) return m[1].trim();
  return hasKorean(s) ? '' : s;
}

/* ── 한국은행(BOK) ──────────────────────────────────────────── */

export function translateBokPeriodEn(periodRaw) {
  const p = String(periodRaw ?? '').trim();
  if (!p) return '';
  const m = p.match(/^(\d{4})년(?:\s*(\d{1,2})\/(\d{1,2})분기|\s*(\d{1,2})월|\s*(상반기|하반기)|\s*(\d)분기)?$/u);
  if (!m) return '';
  const [, year, qNum, qDen, month, half, qOnly] = m;
  if (qNum) {
    // '3/4분기' → Q3 (분모가 4인 표기)
    const q = qDen === '4' ? qNum : qNum;
    return `Q${q} ${year}`;
  }
  if (month) {
    const idx = Number(month) - 1;
    if (idx >= 0 && idx < 12) return `${MONTHS_EN[idx]} ${year}`;
    return String(year);
  }
  if (half) return `${half === '상반기' ? 'H1' : 'H2'} ${year}`;
  if (qOnly) return `Q${qOnly} ${year}`;
  return year;
}

function translateBokBodyEn(body) {
  const s = String(body || '');
  const prelim = s.includes('잠정');
  if (s.includes('외환보유액')) return 'KR FX Reserves';
  if (s.includes('국제수지')) return 'KR Balance of Payments';
  if (s.includes('국민소득') || s.includes('국내총생산') || s.includes('GDP')) {
    return prelim ? 'KR GDP (Prelim)' : 'KR GDP';
  }
  if (s.includes('수출입물가지수') || s.includes('무역지수')) return 'KR Export/Import Prices';
  if (s.includes('결제통화별')) return 'KR Trade by Settlement Currency';
  if (s.includes('지식서비스')) return 'KR Knowledge Services Trade';
  if (s.includes('통화 및 유동성') || s.includes('통화및유동성') || s.includes('M2')) return 'KR Money Supply (M2)';
  if (s.includes('생산자물가')) return prelim ? 'KR Producer Prices (Prelim)' : 'KR Producer Prices';
  if (s.includes('소비자물가')) return prelim ? 'KR CPI (Prelim)' : 'KR CPI';
  if (s.includes('가계대출') || s.includes('가계신용') || s.includes('가계부채')) {
    return prelim ? 'KR Household Loans (Prelim)' : 'KR Household Loans';
  }
  return null;
}

/**
 * BOK 일정 제목 한글 표시 문자열 → 영문.
 * 예) '외환보유액(예정) · 2026년 12월' → 'KR FX Reserves · Dec 2026'
 *     '2026년 3/4분기 국민소득(잠정)' → 'KR GDP (Prelim) · Q3 2026'
 */
export function localizeBokTitle(title, lang = 'ko') {
  const raw = String(title ?? '').trim();
  if (!raw || lang !== 'en' || !hasKorean(raw)) return raw;

  let body = raw;
  let period = '';
  const tail = raw.match(/^(.*?)\s*·\s*(\d{4}년(?:\s*(?:\d{1,2}\/\d{1,2}분기|\d{1,2}월|상반기|하반기|\d분기))?)\s*$/u);
  if (tail) {
    body = tail[1].trim();
    period = tail[2].trim();
  } else {
    const lead = raw.match(/^(\d{4}년(?:\s*(?:\d{1,2}\/\d{1,2}분기|\d{1,2}월|상반기|하반기|\d분기))?)\s+([\s\S]+)$/u);
    if (lead) {
      period = lead[1].trim();
      body = lead[2].trim();
    }
  }

  const bodyEn = translateBokBodyEn(body) || 'KR BOK release';
  const periodEn = translateBokPeriodEn(period);
  return periodEn ? `${bodyEn} · ${periodEn}` : bodyEn;
}

export function localizeBokSourceName(name, lang = 'ko') {
  const raw = String(name ?? '').trim();
  if (lang !== 'en') return raw;
  if (!raw || hasKorean(raw)) return 'Bank of Korea';
  return raw;
}

export function localizeBokIndicatorLabel(label, lang = 'ko') {
  const raw = String(label ?? '').trim();
  if (lang !== 'en') return raw;
  if (!raw) return 'ECOS table / series';
  if (raw.includes('ECOS')) return 'ECOS table / series';
  return hasKorean(raw) ? 'ECOS table / series' : raw;
}

export function localizeBokSourceLabel(label, lang = 'ko') {
  const raw = String(label ?? '').trim();
  if (lang !== 'en') return raw;
  if (!raw) return '';
  if (raw.includes('외환보유액')) return 'Bank of Korea FX Reserves press release';
  if (raw.includes('공표일정')) return 'View Bank of Korea release calendar';
  if (raw.includes('보도자료')) return 'Bank of Korea press release';
  return hasKorean(raw) ? 'Bank of Korea release' : raw;
}

/** ECOS 단위 한글 → 영문 (알 수 없는 한글 단위는 표시 생략) */
const ECOS_UNIT_EN = {
  백만달러: 'USD mn',
  억달러: 'USD 100 mn',
  십억원: 'KRW bn',
  억원: 'KRW 100 mn',
  백만원: 'KRW mn',
  천원: 'KRW thousand',
  원: 'KRW',
  천명: 'thousand persons',
  만명: '10k persons',
  명: 'persons',
  천가구: 'thousand households',
  가구: 'households',
  대: 'units',
  천대: 'thousand units',
  개: 'units',
  pt: 'pt',
  '': '',
};

export function localizeEcosUnit(unit, lang = 'ko') {
  const raw = String(unit ?? '').trim();
  if (lang !== 'en' || !raw) return raw;
  if (Object.prototype.hasOwnProperty.call(ECOS_UNIT_EN, raw)) return ECOS_UNIT_EN[raw];
  const compact = raw.replace(/\s+/g, '');
  if (Object.prototype.hasOwnProperty.call(ECOS_UNIT_EN, compact)) return ECOS_UNIT_EN[compact];
  if (!hasKorean(raw)) return raw;
  return '';
}

export function localizeEcosItemHint(hint, lang = 'ko') {
  const raw = String(hint ?? '').trim();
  if (lang !== 'en' || !raw) return raw;
  if (hasKorean(raw)) return '';
  return raw;
}

/* ── DART 공시(국내 실적·공모) ───────────────────────────────── */

export const DART_KIND_EN = {
  '실적발표': 'Earnings release',
  '실적': 'Earnings',
};

/** DART 보고서명에서 자주 쓰는 유형 → 영문 */
const DART_REPORT_PATTERNS = [
  [/증권신고서.*지분증권/, 'Securities Registration Statement (Equity)'],
  [/소액공모/, 'Small Public Offering Filing (Equity)'],
  [/연결재무제표기준.*영업.*잠정.*실적/, 'Consolidated Operating (Provisional) Earnings (Fair Disclosure)'],
  [/영업.*잠정.*실적/, 'Operating (Provisional) Earnings (Fair Disclosure)'],
  [/영업실적등에대한전망/, 'Operating Earnings Outlook (Fair Disclosure)'],
  [/장래사업.*경영계획/, 'Future Business & Management Plan (Fair Disclosure)'],
  [/수시공시의무관련사항/, 'Ad-hoc Disclosure (Fair Disclosure)'],
];

/**
 * DART 보고서명(report_nm)을 영어 화면용으로 바꾼다.
 * 예) '[첨부정정]연결재무제표기준영업(잠정)실적(공정공시)'
 *     → '[Amended] Consolidated Operating (Provisional) Earnings (Fair Disclosure)'
 */
export function localizeDartReportName(reportNm, lang = 'ko') {
  const raw = String(reportNm ?? '').trim();
  if (lang !== 'en' || !raw || !hasKorean(raw)) return raw;
  let prefix = '';
  let body = raw;
  const amend = raw.match(/^\s*\[([^\]]+)\]\s*(.*)$/u);
  if (amend) {
    const tag = amend[1];
    body = amend[2];
    if (tag.includes('정정')) prefix = '[Amended] ';
    else if (tag.includes('첨부')) prefix = '[Attachment amended] ';
  }
  const compact = body.replace(/\s+/g, '');
  for (const [re, en] of DART_REPORT_PATTERNS) {
    if (re.test(compact)) return `${prefix}${en}`;
  }
  if (compact.includes('잠정') && compact.includes('실적')) {
    return `${prefix}Provisional Earnings (Fair Disclosure)`;
  }
  return hasKorean(raw) ? `${prefix}Regulatory Filing` : raw;
}

/** DART 실적발표 구분 라벨('실적발표' 등) → 영문 */
export function localizeDartKind(kindLabel, lang = 'ko') {
  const raw = String(kindLabel ?? '').trim();
  if (lang !== 'en' || !raw) return raw;
  return DART_KIND_EN[raw] || (hasKorean(raw) ? 'Earnings' : raw);
}
