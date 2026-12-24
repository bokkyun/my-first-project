import {
  useCallback, useEffect, useMemo, useState,
} from 'react';
import { useLocation } from 'react-router-dom';
import LangContext from './langContext';
import {
  normalizeLang,
  readInitialLang,
  readUrlLang,
  syncUrlLang,
  writeStoredLang,
} from './lang';

/**
 * 가벼운 KO/EN 언어 전환 프로바이더
 * - 값 읽기/쓰기 도우미는 ./lang.js, useContext 훅은 ./langContext.js 에 있다.
 * - 전환하면 localStorage(moneycal_lang)에 저장하고 현재 URL 의 `lang` 쿼리도 함께 바꾼다.
 * - 기존 한국어 화면은 lang === 'ko' 일 때 그대로 유지된다. `t(ko, en)` 헬퍼로 문구를 고른다.
 */
export function LangProvider({ children }) {
  const location = useLocation();
  const [lang, setLangState] = useState(readInitialLang);

  // 라우터 링크로 `?lang=...` 가 붙은 URL 에 들어오면 그 값을 따른다.
  // lang 쿼리가 없는 URL 로 이동할 때는 지금 선택을 그대로 유지한다(localStorage 와도 같음).
  useEffect(() => {
    const fromUrl = normalizeLang(new URLSearchParams(location.search).get('lang'));
    if (!fromUrl) return;
    writeStoredLang(fromUrl);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- URL 쿼리 변화에 맞춰 언어를 동기화
    setLangState((prev) => (prev === fromUrl ? prev : fromUrl));
  }, [location.search]);

  // 브라우저 뒤로/앞으로 가기
  useEffect(() => {
    const onPop = () => {
      const fromUrl = readUrlLang();
      if (fromUrl) setLangState(fromUrl);
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.documentElement.lang = lang === 'en' ? 'en' : 'ko';
    document.title = lang === 'en'
      ? 'MoneyCal — IPO, Subscriptions & Team Schedules'
      : 'MoneyCal — 공모·청약과 팀 스케줄';
  }, [lang]);

  const setLang = useCallback((next) => {
    const normalized = next === 'en' ? 'en' : 'ko';
    writeStoredLang(normalized);
    syncUrlLang(normalized);
    setLangState(normalized);
  }, []);

  const toggleLang = useCallback(() => {
    setLangState((prev) => {
      const next = prev === 'en' ? 'ko' : 'en';
      writeStoredLang(next);
      syncUrlLang(next);
      return next;
    });
  }, []);

  const t = useCallback((ko, en) => (lang === 'en' ? en : ko), [lang]);

  const value = useMemo(() => ({ lang, setLang, toggleLang, t }), [lang, setLang, toggleLang, t]);

  return <LangContext.Provider value={value}>{children}</LangContext.Provider>;
}

export default LangProvider;
