import { ANALYSIS_BARS, BREAKOUT_VOLUME_MIN_RATIO, formatPrice, formatRatio, formatVolumeRatio, normalizeCurrency } from './priceAction';

/**
 * 한눈에 보는 매수 가이드 계산 로직 (순수 함수)
 * analyzePriceAction / evaluateEntryLong 결과를 쉬운 한국어(또는 영어) 문장과 숫자로 바꾼다.
 * 화면(BuyGuideCard.jsx)은 이 반환값을 그대로 그리기만 한다.
 * lang 인자는 기본 'ko' — 기존 한국어 호출부와 100% 호환된다.
 */

/** (to - from) / from × 100 */
function pctDiff(from, to) {
  if (!Number.isFinite(from) || !Number.isFinite(to) || from === 0) return null;
  return ((to - from) / from) * 100;
}

/** 부호가 있는 퍼센트 (예: +12.3%, -8.2%) */
function fmtPct(value) {
  if (!Number.isFinite(value)) return '-';
  const sign = value > 0 ? '+' : value < 0 ? '-' : '';
  return `${sign}${Math.abs(value).toFixed(1)}%`;
}

/** 현재가가 매수 구간보다 위/아래인지 쉬운 말로 */
function zoneGapText(price, low, high, lang = 'ko') {
  if (!Number.isFinite(price) || !Number.isFinite(low) || !Number.isFinite(high)) return '';
  if (lang === 'en') {
    if (price > high) {
      const gap = Math.abs(pctDiff(price, high));
      return `${gap.toFixed(1)}% below the current price`;
    }
    if (price < low) {
      const gap = pctDiff(price, low);
      return `${gap.toFixed(1)}% above the current price`;
    }
    return 'Price is inside the zone';
  }
  if (price > high) {
    const gap = Math.abs(pctDiff(price, high));
    return `현재가보다 ${gap.toFixed(1)}% 낮은 자리`;
  }
  if (price < low) {
    const gap = pctDiff(price, low);
    return `현재가보다 ${gap.toFixed(1)}% 높은 자리`;
  }
  return '현재가가 구간 안에 있어요';
}

/**
 * @returns {null | {
 *   price: number,
 *   tone: 'good' | 'wait' | 'warn' | 'watch' | 'stop',
 *   headline: string,
 *   explain: string,
 *   zone: { tag: string | null, value: string, sub: string },
 *   stop: { value: string, sub: string },
 *   target: { value: string, sub: string },
 *   rr: { tone: 'rrGood' | 'rrMid' | 'rrBad', value: string, sub: string },
 *   volume: { tone: 'good' | 'warn' | 'wait', text: string },
 * }}
 */
export function buildBuyGuide(analysis, entryEval, lang = 'ko') {
  if (!analysis) return null;
  const en = lang === 'en';
  const currency = normalizeCurrency(analysis.currency);
  const fmtPrice = (v) => formatPrice(v, currency, lang);

  const price = analysis.currentPrice;
  const entry = analysis.entry || null;
  const low = Number.isFinite(entry?.low) ? entry.low : null;
  const high = Number.isFinite(entry?.high) ? entry.high : null;
  const confirmed = Boolean(entry?.confirmed);
  const stop = Number.isFinite(analysis.stop) ? analysis.stop : null;
  const rr = analysis.riskReward || null;
  const cur = rr?.current || null;
  const belowStop = cur?.state === 'belowStop';
  const pastTarget = cur?.state === 'pastTarget';
  const inEntryZone = Boolean(entryEval?.inEntryZone);
  const volumeCheck = analysis.volumeCheck || null;
  const volumeRatio = Number.isFinite(volumeCheck?.ratio) ? volumeCheck.ratio : null;
  const volumeOk = volumeCheck && (volumeCheck.ok === true || volumeCheck.ok === false) ? volumeCheck.ok : null;
  const minVolumeRatio = Number.isFinite(volumeCheck?.minRatio) ? volumeCheck.minRatio : BREAKOUT_VOLUME_MIN_RATIO;

  // ── 한 줄 결론 ──
  let tone = 'watch';
  let headline = en
    ? '👀 Before the trend breakout · wait for the pullback after confirmation'
    : '👀 아직 추세 돌파 전 · 돌파 확인 후 눌림목 대기';
  let explain = en
    ? 'No trend breakout yet, so this is not an entry signal. After the breakout is confirmed, buying on a pullback to around this zone is the better spot.'
    : '아직 추세를 돌파하지 않아 진입 신호는 아니에요. 돌파가 확인된 뒤 이 구간 부근까지 눌려올 때 사는 게 좋아요.';

  if (!entry) {
    headline = en
      ? '👀 Not enough data to calculate a buy zone'
      : '👀 매수 구간을 계산할 데이터가 부족해요';
    explain = en
      ? 'Once more chart data builds up, the most efficient buy zone will be shown.'
      : '차트 데이터가 더 쌓이면 가장 효율적인 매수 구간을 알려드릴게요.';
  } else if (belowStop) {
    tone = 'stop';
    headline = en
      ? '🛑 Below the stop level · stay out for now'
      : '🛑 손절 기준 아래 · 지금은 관망 권장';
    explain = en
      ? `The price has fallen below the stop level (${fmtPrice(stop)}). Buying now risks a larger loss — better to wait.`
      : `지금 가격이 손절 기준(${fmtPrice(stop)}) 아래로 내려왔어요. 지금 사면 손실이 커지기 쉬우니 지켜보는 게 좋아요.`;
  } else if (inEntryZone) {
    if (volumeOk === false) {
      tone = 'warn';
      headline = en
        ? '⚠️ In the zone, but breakout volume is low'
        : '⚠️ 구간 안이지만 돌파 거래량 부족';
      explain = en
        ? `The price is inside the most efficient buy zone (${fmtPrice(low)}–${fmtPrice(high)}), but breakout volume was ${formatVolumeRatio(volumeRatio)}x the 20-day average, below the ${minVolumeRatio}x requirement. It is not treated as a signal until a high-volume breakout is confirmed.`
        : `지금 가격이 가장 효율적인 매수 구간(${fmtPrice(low)}~${fmtPrice(high)}) 안에 있지만, 돌파할 때 거래량이 20일 평균의 ${formatVolumeRatio(volumeRatio)}배로 ${minVolumeRatio}배에 못 미쳐요. 거래량이 붙은 돌파가 확인될 때까지는 신호로 보지 않아요.`;
    } else {
      tone = 'good';
      headline = en
        ? '🟢 Now inside the efficient buy zone'
        : '🟢 지금 매수 효율 구간 안입니다';
      const extra = [
        Number.isFinite(pctDiff(price, stop))
          ? (en ? `to stop ${fmtPct(pctDiff(price, stop))}` : `손절까지 ${fmtPct(pctDiff(price, stop))}`)
          : '',
        rr && Number.isFinite(rr.target1)
          ? (en ? `to TP1 ${fmtPct(pctDiff(price, rr.target1))}` : `1차 익절 목표까지 ${fmtPct(pctDiff(price, rr.target1))}`)
          : '',
      ].filter(Boolean).join(', ');
      explain = en
        ? `The price is inside the most efficient buy zone (${fmtPrice(low)}–${fmtPrice(high)}).${extra ? ` From here: ${extra}.` : ''}`
        : `지금 가격이 가장 효율적인 매수 구간(${fmtPrice(low)}~${fmtPrice(high)}) 안에 있어요.${extra ? ` 여기서 사면 ${extra}예요.` : ''}`;
    }
  } else if (confirmed && price > high) {
    tone = 'wait';
    headline = en
      ? '⏳ Rising after breakout · wait for the pullback'
      : '⏳ 돌파 후 상승 중 · 눌림목 대기';
    explain = en
      ? `It already broke out and is rising, so the current price is stretched. Wait for a pullback into the ${fmtPrice(low)}–${fmtPrice(high)} zone.`
      : `이미 돌파하고 오르는 중이라 지금은 가격이 부담스러워요. ${fmtPrice(low)}~${fmtPrice(high)} 구간까지 눌려올 때를 기다리세요.`;
  } else if (confirmed && price < low) {
    tone = 'warn';
    headline = en
      ? '⚠️ Fell below the entry zone · confirm support'
      : '⚠️ 진입 구간 아래 이탈 · 지지 확인 필요';
    explain = en
      ? `The price has dropped below the buy zone. Do not rush until support is confirmed above the stop level (${fmtPrice(stop)}).`
      : `가격이 매수 구간 아래로 내려왔어요. 손절 기준(${fmtPrice(stop)}) 위에서 지지가 확인될 때까지는 서두르지 마세요.`;
  } else {
    explain = en
      ? `No breakout yet, so this is not an entry signal. After the breakout is confirmed, buy on a pullback to around ${fmtPrice(low)}–${fmtPrice(high)}.`
      : `아직 돌파 전이라 진입 신호는 아니에요. 돌파가 확인된 뒤 ${fmtPrice(low)}~${fmtPrice(high)} 부근까지 눌려올 때 사는 게 좋아요.`;
  }

  // ── 1. 가장 효율적인 매수 구간 ──
  let zoneTag = null;
  let zoneSub = en ? 'Could not calculate the zone' : '구간을 계산하지 못했어요';
  if (entry) {
    if (inEntryZone) {
      zoneSub = en
        ? 'Price is inside the zone · a good spot to buy now'
        : '현재가가 구간 안에 있어요 · 지금 사기 좋은 자리';
    } else if (!confirmed) {
      zoneTag = en ? 'Around here after breakout confirmation' : '돌파 확인 후 이 부근';
      zoneSub = en
        ? `Buy around this zone after breakout confirmation · ${zoneGapText(price, low, high, lang)}`
        : `돌파 확인 후 이 구간 부근에서 매수 · ${zoneGapText(price, low, high, lang)}`;
    } else if (price > high) {
      zoneSub = en
        ? `${zoneGapText(price, low, high, lang)} · wait for the pullback into this zone`
        : `${zoneGapText(price, low, high, lang)} · 이 구간까지 눌림목 대기`;
    } else {
      zoneSub = en
        ? `${zoneGapText(price, low, high, lang)} · reclaim this zone to enter`
        : `${zoneGapText(price, low, high, lang)} · 이 구간을 회복해야 진입`;
    }
  }

  // ── 2. 손절 기준 ──
  let stopSub = en ? 'Could not calculate the stop loss' : '손절가를 계산하지 못했어요';
  if (stop != null) {
    if (belowStop) {
      stopSub = en ? 'Price is already below the stop level' : '현재가가 이미 손절 기준 아래예요';
    } else {
      stopSub = en
        ? `${confirmed ? '' : 'Watch-zone basis · '}${fmtPct(pctDiff(price, stop))} vs. current price`
        : `${confirmed ? '' : '관심 구간 기준 · '}현재가 대비 ${fmtPct(pctDiff(price, stop))}`;
    }
  }

  // ── 3. 목표 가격 ──
  let targetSub = en ? 'Could not calculate targets' : '목표가를 계산하지 못했어요';
  if (rr && Number.isFinite(rr.entry) && Number.isFinite(rr.target1) && Number.isFinite(rr.target2)) {
    const p1 = pctDiff(rr.entry, rr.target1);
    const p2 = pctDiff(rr.entry, rr.target2);
    targetSub = en
      ? `${pastTarget ? 'Already above the TP1 target · ' : ''}From the buy zone: ${fmtPct(p1)} to ${fmtPct(p2)}`
      : `${pastTarget ? '이미 1차 익절 목표를 넘었어요 · ' : ''}매수 구간에서 사면 ${fmtPct(p1)} ~ ${fmtPct(p2)}`;
  }

  // ── 4. 기대 손익비 ──
  const ratio1 = Number.isFinite(rr?.ratio1) ? rr.ratio1 : null;
  const rrTone = ratio1 == null
    ? 'rrMid'
    : ratio1 >= 1.5
      ? 'rrGood'
      : ratio1 >= 1
        ? 'rrMid'
        : 'rrBad';
  const unit = en
    ? (currency === 'USD' ? 'USD' : 'KRW')
    : (currency === 'USD' ? '달러' : '원');
  const rrSub = ratio1 != null
    ? (en
      ? `For 1 ${unit} at risk: ${ratio1.toFixed(2)} ${unit} potential gain`
      : `1${unit} 손실 위험 대비 ${ratio1.toFixed(2)}${unit} 기대 수익`)
    : (en ? 'Could not calculate R:R' : '손익비를 계산하지 못했어요');

  // ── 5. 돌파 거래량 조건 ──
  const volumeTone = volumeOk === true ? 'good' : volumeOk === false ? 'warn' : 'wait';
  let volumeText;
  if (en) {
    volumeText = volumeRatio != null
      ? (volumeOk === true
        ? `📊 Breakout volume: ${formatVolumeRatio(volumeRatio)}x the 20-day average ✓ Confirmed (min ${minVolumeRatio}x)`
        : volumeOk === false
          ? `📊 Breakout volume: ${formatVolumeRatio(volumeRatio)}x the 20-day average ⚠️ Low volume (needs ${minVolumeRatio}x or more)`
          : `📊 Breakout volume: ${formatVolumeRatio(volumeRatio)}x the 20-day average — no average volume data`)
      : `📊 Breakout volume: must be at least ${minVolumeRatio}x the 20-day average to count as a signal`;
  } else {
    volumeText = volumeRatio != null
      ? (volumeOk === true
        ? `📊 돌파 거래량: 20일 평균의 ${formatVolumeRatio(volumeRatio)}배 ✓ 거래량 확인 (기준 ${minVolumeRatio}배 이상)`
        : volumeOk === false
          ? `📊 돌파 거래량: 20일 평균의 ${formatVolumeRatio(volumeRatio)}배 ⚠️ 거래량 부족 (기준 ${minVolumeRatio}배 이상 필요)`
          : `📊 돌파 거래량: 20일 평균의 ${formatVolumeRatio(volumeRatio)}배 — 평균 거래량 정보 없음`)
      : `📊 돌파 거래량: 돌파할 때 거래량이 20일 평균의 ${minVolumeRatio}배 이상이어야 신호로 인정`;
  }

  // ── 6. FVG(페어 밸류 갭) 한 줄 — 미충족 갭 최신순, 눌림목 구간과 겹치면 강조 ──
  const fvgs = Array.isArray(analysis.fvgs) ? analysis.fvgs : [];
  const overlapFvg = fvgs.find((f) => f.overlapsEntry) || null;
  const fvgDirLabel = (f) => (en
    ? (f.direction === 'bullish' ? 'Bullish' : 'Bearish')
    : (f.direction === 'bullish' ? '불리시(상승)' : '베어리시(하락)'));
  const fvgPosLabel = (f) => (en
    ? (f.pricePosition === 'inside' ? 'Price inside FVG' : f.pricePosition === 'below' ? 'Price below FVG' : 'Price above FVG')
    : (f.pricePosition === 'inside' ? '현재가가 FVG 안' : f.pricePosition === 'below' ? '현재가가 FVG 아래' : '현재가가 FVG 위'));
  const fvgRange = (f) => `${fmtPrice(f.low)} ~ ${fmtPrice(f.high)}`;
  let fvgTone = 'slate';
  let fvgText;
  if (overlapFvg) {
    fvgTone = 'gold';
    fvgText = en
      ? `✨ FVG (Fair Value Gap) ${fvgDirLabel(overlapFvg)} ${fvgRange(overlapFvg)} — ✓ overlaps the pullback zone — better spot`
      : `✨ FVG(페어 밸류 갭) ${fvgDirLabel(overlapFvg)} ${fvgRange(overlapFvg)} — ✓ 눌림목 구간과 겹침 — 더 좋은 자리`;
  } else if (fvgs.length > 0) {
    const top = fvgs[0];
    fvgTone = top.direction === 'bullish' ? 'pink' : 'slate';
    fvgText = en
      ? `🟪 FVG (Fair Value Gap): ${fvgs.length} open · ${fvgDirLabel(top)} ${fvgRange(top)} (${fvgPosLabel(top)})`
      : `🟪 FVG(페어 밸류 갭): 미충족 ${fvgs.length}개 · ${fvgDirLabel(top)} ${fvgRange(top)} (${fvgPosLabel(top)})`;
  } else {
    fvgText = en
      ? `FVG (Fair Value Gap): no unfilled FVG in the last ${ANALYSIS_BARS} bars`
      : `FVG(페어 밸류 갭): 최근 ${ANALYSIS_BARS}봉 안에 미충족 FVG가 없어요`;
  }

  return {
    price,
    tone,
    headline,
    explain,
    zone: {
      tag: zoneTag,
      value: entry ? `${fmtPrice(low)} ~ ${fmtPrice(high)}` : '-',
      sub: zoneSub,
    },
    stop: {
      value: stop != null ? fmtPrice(stop) : '-',
      sub: stopSub,
    },
    target: {
      value: rr ? `${fmtPrice(rr.target1)} ~ ${fmtPrice(rr.target2)}` : '-',
      sub: targetSub,
    },
    rr: {
      tone: rrTone,
      value: ratio1 != null ? formatRatio(ratio1) : '-',
      sub: rrSub,
    },
    volume: {
      tone: volumeTone,
      text: volumeText,
    },
    fvg: {
      tone: fvgTone,
      text: fvgText,
    },
  };
}
