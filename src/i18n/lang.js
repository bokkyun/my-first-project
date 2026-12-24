/**
 * 언어 값·URL 도우미 (컴포넌트가 아닌 순수 함수 모음)
 *
 * 우선순위: URL 쿼리 `?lang=en|ko` → localStorage(`moneycal_lang`) → 기본 `'ko'`
 */
export const LANG_STORAGE_KEY = 'moneycal_lang';
export const DEFAULT_LANG = 'ko';

export function normalizeLang(value) {
  const s = String(value ?? '').trim().toLowerCase();
  if (!s) return null;
  if (s === 'en' || s.startsWith('en-') || s.startsWith('en_')) return 'en';
  if (s === 'ko' || s.startsWith('ko-') || s.startsWith('ko_')) return 'ko';
  return null;
}

export function readUrlLang() {
  if (typeof window === 'undefined') return null;
  try {
    return normalizeLang(new URLSearchParams(window.location.search).get('lang'));
  } catch {
    return null;
  }
}

export function readStoredLang() {
  if (typeof window === 'undefined') return null;
  try {
    return normalizeLang(window.localStorage.getItem(LANG_STORAGE_KEY));
  } catch {
    return null;
  }
}

export function writeStoredLang(lang) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LANG_STORAGE_KEY, lang);
  } catch {
    /* 저장소를 못 쓰면 이번 세션 동안만 유지 */
  }
}

export function readInitialLang() {
  const fromUrl = readUrlLang();
  if (fromUrl) {
    writeStoredLang(fromUrl);
    return fromUrl;
  }
  return readStoredLang() || DEFAULT_LANG;
}

/** 페이지 이동 링크에 현재 언어를 쿼리로 붙인다. withLang('/chart-tool', 'en') → '/chart-tool?lang=en' */
export function withLang(path, lang) {
  const raw = String(path ?? '/');
  const [beforeHash, hash = ''] = raw.split('#');
  const [pathname, query = ''] = beforeHash.split('?');
  const params = new URLSearchParams(query);
  params.set('lang', lang === 'en' ? 'en' : 'ko');
  const qs = params.toString();
  return `${pathname}${qs ? `?${qs}` : ''}${hash ? `#${hash}` : ''}`;
}

/** 현재 URL 의 lang 쿼리만 바꾼다 (다른 쿼리·해시는 유지) */
export function syncUrlLang(lang) {
  if (typeof window === 'undefined') return;
  try {
    const url = new URL(window.location.href);
    if (url.searchParams.get('lang') !== lang) {
      url.searchParams.set('lang', lang);
      window.history.replaceState(window.history.state, '', url.toString());
    }
  } catch {
    /* ignore */
  }
}
