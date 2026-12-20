/**
 * Cloudflare Pages Function — 업비트 원화(KRW) 마켓 목록
 *
 *   GET /api/crypto-markets
 *
 * 응답: { ok, count, markets: [{ market: 'KRW-BTC', ticker: 'BTC', koreanName: '비트코인', englishName: 'Bitcoin' }, ...] }
 * 실제 조회 로직은 chart.js 의 handleCryptoMarkets 를 그대로 씁니다(5분 캐시).
 */

import { handleCryptoMarkets, onRequestOptions } from './chart.js';

export { onRequestOptions };

export function onRequestGet() {
  return handleCryptoMarkets();
}
