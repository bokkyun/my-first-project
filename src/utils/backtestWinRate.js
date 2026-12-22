/**
 * 과거 일봉 캔들 기반 승률 백테스트 — Entry Long 매수 시그널 · 3단계 익절(TP1~3) · SL 도달률
 *
 * - 실제 일봉 OHLC 데이터만으로 계산한다. (임의의 승률 수치 없음)
 * - 각 봉 시점까지의 데이터만 잘라 analyzePriceAction / evaluateEntryLong 을 다시 돌려
 *   "그날 그 시점에 알 수 있었던" 진입 시그널(BOS 돌파 확인 후 Entry Long 구간 안)을 찾는다 (워크포워드).
 * - 시그널이 나온 봉의 다음 봉부터 고가/저가로 SL · TP1 · TP2 · TP3 도달을 판정한다.
 *   · SL을 먼저 닿으면 그 시점에 종료(이후 목표 도달은 세지 않음)
 *   · TP1 → TP2 → TP3 는 닿은 순서대로 누적 집계하고 TP3에 닿으면 종료
 *   · 한 봉 안에서 SL과 목표가가 동시에 닿으면 보수적으로 SL을 먼저 닿은 것으로 본다
 * - 포지션이 열려 있는 동안(종료 전)의 중복 시그널은 새 표본으로 세지 않는다.
 */

import {
  ANALYSIS_BARS,
  analyzePriceAction,
  buildTpPlan,
  evaluateEntryLong,
  isValidCandle,
} from './priceAction';

export const BACKTEST_MIN_HISTORY = 20;

function emptyResult(bars, lastDate) {
  return {
    bars,
    from: null,
    to: lastDate ?? null,
    evaluatedBars: 0,
    total: 0,
    tp1: 0,
    tp2: 0,
    tp3: 0,
    sl: 0,
    tp1Pct: 0,
    tp2Pct: 0,
    tp3Pct: 0,
    slPct: 0,
    winRate: null,
    signals: [],
  };
}

/** 시그널 다음 봉부터 SL · TP1 · TP2 · TP3 중 어디에 먼저 닿았는지 판정 */
function simulateTrade(list, signalIndex, plan) {
  const n = list.length;
  let tp1Index = null;
  let tp2Index = null;
  let tp3Index = null;
  let slIndex = null;
  for (let j = signalIndex + 1; j < n; j += 1) {
    const c = list[j];
    // 같은 봉에서 SL과 목표가가 함께 닿으면 보수적으로 SL 먼저 처리
    if (c.low <= plan.sl) {
      slIndex = j;
      break;
    }
    if (c.high >= plan.tp3) {
      if (tp1Index == null) tp1Index = j;
      if (tp2Index == null) tp2Index = j;
      tp3Index = j;
      break;
    }
    if (tp2Index == null && c.high >= plan.tp2) tp2Index = j;
    if (tp1Index == null && c.high >= plan.tp1) tp1Index = j;
  }
  const endIndex = slIndex ?? tp3Index ?? (n - 1);
  const pending = slIndex == null && tp3Index == null;
  return { tp1Index, tp2Index, tp3Index, slIndex, endIndex, pending };
}

/**
 * @param {Array<{date:string, open:number, high:number, low:number, close:number, volume:number}>} candles
 * @returns {{
 *   bars:number, from:string|null, to:string|null, evaluatedBars:number,
 *   total:number, tp1:number, tp2:number, tp3:number, sl:number,
 *   tp1Pct:number, tp2Pct:number, tp3Pct:number, slPct:number,
 *   winRate:number|null,
 *   signals:Array<{index:number,date:string,entry:number,sl:number,tp1:number,tp2:number,tp3:number,
 *     tp1Index:number|null,tp2Index:number|null,tp3Index:number|null,slIndex:number|null,endIndex:number,pending:boolean}>
 * }}
 */
export function runWinRateBacktest(candles, { currency = 'KRW' } = {}) {
  const list = (candles || []).filter(isValidCandle);
  const n = list.length;
  const lastDate = n > 0 ? list[n - 1].date : null;
  if (n < BACKTEST_MIN_HISTORY + 2) return emptyResult(n, lastDate);

  const signals = [];
  let tradeEnd = -1;
  let prevInZone = false;
  let evaluatedBars = 0;

  for (let i = BACKTEST_MIN_HISTORY; i < n; i += 1) {
    // 그 봉 시점까지의 데이터만으로 분석 (미래 데이터 참조 없음)
    const slice = list.slice(Math.max(0, i + 1 - ANALYSIS_BARS), i + 1);
    const analysis = analyzePriceAction(slice, { currency });
    const ev = analysis ? evaluateEntryLong(analysis) : null;
    const inZone = Boolean(ev?.inEntryZone);
    evaluatedBars += 1;

    // 마지막 봉은 이후 봉이 없어 결과를 판정할 수 없으므로 시그널·집계에서 제외
    if (inZone && !prevInZone && i > tradeEnd && i < n - 1) {
      const plan = buildTpPlan(analysis);
      if (plan?.ordered) {
        const sim = simulateTrade(list, i, plan);
        signals.push({
          index: i,
          date: list[i].date,
          entry: plan.entry,
          sl: plan.sl,
          tp1: plan.tp1,
          tp2: plan.tp2,
          tp3: plan.tp3,
          ...sim,
        });
        tradeEnd = sim.endIndex;
      }
    }
    prevInZone = inZone;
  }

  const reached = (key) => signals.filter((s) => s[key] != null).length;
  const total = signals.length;
  const tp1 = reached('tp1Index');
  const tp2 = reached('tp2Index');
  const tp3 = reached('tp3Index');
  const sl = reached('slIndex');
  const pct = (c) => (total > 0 ? Math.round((c / total) * 100) : 0);

  return {
    bars: n,
    from: list[BACKTEST_MIN_HISTORY].date,
    to: lastDate,
    evaluatedBars,
    total,
    tp1,
    tp2,
    tp3,
    sl,
    tp1Pct: pct(tp1),
    tp2Pct: pct(tp2),
    tp3Pct: pct(tp3),
    slPct: pct(sl),
    winRate: total > 0 ? pct(tp1) : null,
    signals,
  };
}
