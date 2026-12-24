import { createContext, useContext } from 'react';
import { DEFAULT_LANG } from './lang';

/** 언어 컨텍스트 — LangProvider 가 채우고 useLang() 으로 읽는다 */
const LangContext = createContext({
  lang: DEFAULT_LANG,
  setLang: () => {},
  toggleLang: () => {},
  t: (ko) => ko,
});

export function useLang() {
  return useContext(LangContext);
}

export default LangContext;
