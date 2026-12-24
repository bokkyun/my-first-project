/**
 * 금융감독원 전자공시 Open DART — 공시 목록 API
 * @see https://opendart.fss.or.kr/
 *
 * 공모·IPO에 쓰는 조합: pblntf_ty=C(발행공시), pblntf_detail_ty=C001(증권신고·지분증권)
 * ※ Open DART 공식: F=외부감사관련 (증권신고 아님). Claude 등이 F를 증권신고로 안내한 경우 오류입니다.
 * `rcept_dt`: 공시 접수일(캘린더 일정일)
 *
 * 인증키는 VITE_DART_CRTFC_KEY (절대 소스에 하드코딩하지 않음)
 */

function ymd8(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}${m}${day}`;
}

/** 보이는 달 [start, end] Date (시간 무시) */
export function getMonthRangeYmd8(start, end) {
  const a = ymd8(start);
  const b = ymd8(end);
  return a <= b ? { bgn_de: a, end_de: b } : { bgn_de: b, end_de: a };
}

function parseRceptYmdToIso(ymd8) {
  if (!ymd8 || String(ymd8).length < 8) return null;
  const s = String(ymd8).replace(/\D/g, '');
  if (s.length < 8) return null;
  const y = s.slice(0, 4);
  const m = s.slice(4, 6);
  const d = s.slice(6, 8);
  return `${y}-${m}-${d}T00:00:00`;
}

function rceptYmdToIsoEnd(ymd8) {
  const start = parseRceptYmdToIso(ymd8);
  if (!start) return null;
  const dt = new Date(start);
  dt.setHours(23, 59, 59, 999);
  return dt.toISOString();
}

/**
 * @param {object} row — API list 항목
 * @param {number} index
 * @returns {object|null} 캘린더 이벤트 형태
 */
/**
 * 보고서명 정규화 후 증권신고(지분증권) 여부 — Flutter `dart_ipo_api.dart` 와 동일.
 */
export function isDartIpoSecuritiesRegistrationRow(row) {
  if (!row || typeof row !== 'object') return false;
  let n = row.report_nm != null ? String(row.report_nm) : '';
  if (!n.trim()) return false;
  n = n.replace(/[\s\u00A0\u3000]/g, '');
  n = n.replace(/（/g, '(').replace(/）/g, ')');
  n = n.replace(/［/g, '[').replace(/］/g, ']');
  if (n === '증권신고서(지분증권)' || n === '[기재정정]증권신고서(지분증권)') return true;
  return n.includes('증권신고서') && n.includes('지분증권');
}

export function mapDartListItemToCalendarEvent(row, index) {
  if (!row || typeof row !== 'object') return null;
  if (!isDartIpoSecuritiesRegistrationRow(row)) return null;
  const rcept = row.rcept_dt != null ? String(row.rcept_dt).trim() : '';
  if (!rcept) return null;
  const starts = parseRceptYmdToIso(rcept);
  if (!starts) return null;
  const ends = rceptYmdToIsoEnd(rcept) || starts;
  const corp = String(row.corp_name || row.flr_nm || '기업').trim() || '기업';
  const rno = row.rcept_no != null ? String(row.rcept_no) : `i${index}`;
  const id = `dart-ipo-${rno.replace(/[^a-zA-Z0-9-_]/g, '_')}`.slice(0, 90);

  return {
    id,
    title: corp,
    starts_at: starts,
    ends_at: ends,
    is_all_day: true,
    color: '#1b5e20',
    _external: 'ipo',
    _dartRaw: row,
    creator_id: null,
    creatorNickname: null,
  };
}

/**
 * 거래소 공정공시(I002) 중 «실적 발표» — 보고서명에 `(잠정)실적` 이 들어간 건만.
 *   · 영업(잠정)실적(공정공시) / 연결재무제표기준영업(잠정)실적(공정공시)
 *   · [첨부정정]·[기재정정] 접두어는 포함되지만, «실적 전망(공정공시)» 은 제외된다.
 *   · 철회(rm 에 '철') 된 공시는 제외.
 */
export function isDartProvisionalEarningsRow(row) {
  const nm = row && row.report_nm != null ? String(row.report_nm).replace(/\s+/g, '') : '';
  if (!nm) return false;
  if (String(row.rm || '').includes('철')) return false;
  if (nm.includes('(잠정)실적')) return true;
  return nm.includes('잠정실적');
}

/**
 * 사업·분기·잠정실적 등 list.json 행 → 캘린더 이벤트
 * @param {object} row
 * @param {number} index
 * @param {{ kindLabel: string }} opts
 */
export function mapDartReportRowToCalendarEvent(row, index, { kindLabel }) {
  if (!row || typeof row !== 'object') return null;
  const rcept = row.rcept_dt != null ? String(row.rcept_dt).trim() : '';
  if (!rcept) return null;
  const starts = parseRceptYmdToIso(rcept);
  if (!starts) return null;
  const ends = rceptYmdToIsoEnd(rcept) || starts;
  const corp = String(row.corp_name || row.flr_nm || '기업').trim() || '기업';
  const rno = row.rcept_no != null ? String(row.rcept_no) : `r${index}`;
  const id = `dart-rpt-${rno.replace(/[^a-zA-Z0-9-_]/g, '_')}`.slice(0, 90);

  return {
    id,
    title: corp,
    starts_at: starts,
    ends_at: ends,
    is_all_day: true,
    color: '#0d47a1',
    market: 'KR',
    _external: 'dart-report',
    _dartReportKind: kindLabel,
    _dartRaw: row,
    creator_id: null,
    creatorNickname: null,
  };
}

export function buildDartListQuery(viewStart, viewEnd) {
  const key = (import.meta.env.VITE_DART_CRTFC_KEY || '').trim();
  const { bgn_de, end_de } = getMonthRangeYmd8(viewStart, viewEnd);
  const pblntfTy = (import.meta.env.VITE_DART_PBLNTF_TY || 'C').trim() || 'C';
  const detailTy = (import.meta.env.VITE_DART_PBLNTF_DETAIL_TY || 'C001').trim() || 'C001';
  const pageCount = String(import.meta.env.VITE_DART_PAGE_COUNT || '100');
  const q = new URLSearchParams({
    crtfc_key: key,
    pblntf_ty: pblntfTy,
    pblntf_detail_ty: detailTy,
    bgn_de,
    end_de,
    page_no: '1',
    page_count: pageCount,
  });
  return { query: q.toString(), keyPresent: Boolean(key) };
}

/**
 * @returns {string} list.json 풀 URL (쿼리는 별도)
 */
export function dartListPath() {
  return '/api/list.json';
}

/**
 * @param {string} path — `/api/list.json`
 * @param {string} query — `crtfc_key=...`
 */
export function toDartAbsoluteUrl(path, query) {
  const p = path.startsWith('/') ? path : `/${path}`;
  const q = query && !query.startsWith('?') ? `?${query}` : (query || '');
  if (import.meta.env.DEV) {
    return `/__opendart_proxy${p}${q}`;
  }
  const origin = (import.meta.env.VITE_DART_OPENDART_ORIGIN || 'https://opendart.fss.or.kr')
    .replace(/\/$/, '');
  return `${origin}${p}${q}`;
}

/**
 * DART list.json 응답 파싱
 */
export function parseDartListResponse(json) {
  if (!json || typeof json !== 'object') {
    return { list: [], error: '빈 응답입니다.', totalPage: 0 };
  }
  if (String(json.status) === '013') {
    /** 013 = 조회된 데이터 없음(정상) — 공시가 없는 달에 오류로 표시하지 않는다 */
    return { list: [], error: null, totalPage: 0 };
  }
  if (String(json.status) !== '000') {
    return {
      list: [],
      error: String(json.message || 'API 오류'),
      totalPage: 0,
    };
  }
  const list = Array.isArray(json.list) ? json.list : [];
  const totalPage = Number(json.total_page) || 1;
  return { list, error: null, totalPage };
}

/**
 * 여러 페이지 수집 (최대 maxPages)
 * @param {string} path
 * @param {{ bgn_de: string, end_de: string }} ymd
 * @param {number} [maxPages=25]
 * @param {(page:number)=>Promise<Response>} [fetchImpl]
 */
/**
 * @param {{ pblntf_ty?: string, pblntf_detail_ty?: string }|null} queryOverrides — 비우면 IPO용 환경변수(C/C001) 사용
 */
export async function fetchDartListAllPages(path, ymd, maxPages = 25, fetchImpl = fetch, queryOverrides = null) {
  const key = (import.meta.env.VITE_DART_CRTFC_KEY || '').trim();
  if (!key) {
    return { items: [], error: 'DART API 인증키가 없습니다. VITE_DART_CRTFC_KEY 를 설정하세요.' };
  }
  /** queryOverrides 에 pblntf_ty: null 을 넘기면 pblntf_ty 없이 pblntf_detail_ty 만 보낸다.
   *  (DART list.json 은 pblntf_ty 와 pblntf_detail_ty 를 함께 주면 상세유형 필터를 무시하는 동작이 있어,
   *   실적 공시는 pblntf_detail_ty=I002 만으로 조회한다.) */
  const hasTyOverride = queryOverrides != null && Object.prototype.hasOwnProperty.call(queryOverrides, 'pblntf_ty');
  const pblntfTy = hasTyOverride
    ? String(queryOverrides.pblntf_ty ?? '').trim()
    : ((import.meta.env.VITE_DART_PBLNTF_TY || 'C').trim() || 'C');
  const detailTy = (queryOverrides?.pblntf_detail_ty || import.meta.env.VITE_DART_PBLNTF_DETAIL_TY || 'C001').trim() || 'C001';
  const pageCount = String(import.meta.env.VITE_DART_PAGE_COUNT || '100');

  const buildQs = (pageNo) => {
    const qs = new URLSearchParams({
      crtfc_key: key,
      bgn_de: ymd.bgn_de,
      end_de: ymd.end_de,
      page_no: String(pageNo),
      page_count: pageCount,
    });
    if (pblntfTy) qs.set('pblntf_ty', pblntfTy);
    if (detailTy) qs.set('pblntf_detail_ty', detailTy);
    return qs.toString();
  };

  const fetchOne = async (pageNo) => {
    const url = toDartAbsoluteUrl(path, buildQs(pageNo));
    const res = await fetchImpl(url, { method: 'GET' });
    const json = await res.json().catch(() => ({}));
    return { pageNo, res, json };
  };

  const first = await fetchOne(1);
  if (!first.res.ok) {
    return { items: [], error: `HTTP ${first.res.status}` };
  }
  const parsed1 = parseDartListResponse(first.json);
  if (parsed1.error) {
    return { items: [], error: parsed1.error };
  }

  const totalPage = Number(parsed1.totalPage) || 1;
  const lastPage = Math.min(totalPage, Math.max(1, Number(maxPages) || 25));
  const all = [...parsed1.list];

  if (lastPage <= 1) {
    return { items: all, error: null };
  }

  const restNums = [];
  for (let p = 2; p <= lastPage; p += 1) restNums.push(p);

  const settled = await Promise.all(restNums.map((pageNo) => fetchOne(pageNo)));
  for (const { res, json } of settled) {
    if (!res.ok) {
      return { items: all, error: `HTTP ${res.status}` };
    }
    const parsed = parseDartListResponse(json);
    if (parsed.error) {
      return { items: all, error: parsed.error };
    }
    all.push(...parsed.list);
  }

  return { items: all, error: null };
}
