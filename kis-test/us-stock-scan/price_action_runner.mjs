// 입력: JSON 파일 {티커: [{date,open,high,low,close,volume}, ...]}  출력: stdout JSON {티커: 분석 요약}
// 분석 로직은 머니캘 차트분석기 src/utils/priceAction.js 를 그대로 쓴다(마지막 120봉).
import { readFileSync } from 'node:fs';
import { existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';

// 저장소 안에서는 차트분석기 원본(src/utils/priceAction.js)을, 따로 복사해 쓸 때는 같은 폴더의 priceAction.mjs 를 쓴다.
const here = dirname(fileURLToPath(import.meta.url));
const repoPath = join(here, '..', '..', 'src', 'utils', 'priceAction.js');
const localPath = join(here, 'priceAction.mjs');
const { analyzePriceAction, ANALYSIS_BARS } = await import(pathToFileURL(existsSync(localPath) ? localPath : repoPath).href);

const data = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const out = {};
for (const [sym, candles] of Object.entries(data)) {
  try {
    const a = analyzePriceAction(candles.slice(-ANALYSIS_BARS));
    if (!a) { out[sym] = null; continue; }
    out[sym] = {
      trend: a.trend, trendLabel: a.trendLabel, currentPrice: a.currentPrice, lastDate: a.lastDate,
      bos: a.bos ? { level: a.bos.level, breakIndex: a.bos.breakIndex ?? null, broken: !!a.bos.broken } : null,
      volumeCheck: a.volumeCheck,
      entry: a.entry ? { low: a.entry.low, high: a.entry.high, confirmed: !!a.entry.confirmed } : null,
      stop: a.stop,
      riskReward: a.riskReward ? {
        target1: a.riskReward.target1, target2: a.riskReward.target2,
        ratio1: a.riskReward.ratio1, ratio2: a.riskReward.ratio2,
      } : null,
    };
  } catch (e) {
    out[sym] = { error: String(e) };
  }
}
process.stdout.write(JSON.stringify(out));
