/**
 * 차트 이름표 배치. 가격선 이름표가 서로 겹치지 않게 세로로 쌓고,
 * 봉을 가장 적게 가리는 가로 위치를 고른다. (그리기와 무관한 순수 계산)
 */

/**
 * 이름표를 가격 순서대로 쌓는다. 원래 선 위치(lineY)에서 최대한 덜 움직인다.
 * 자리가 모자라면 priority 가 낮은 것부터 뺀다.
 * items: [{ lineY, priority, ... }] → [{ ...item, top }] (top 오름차순)
 */
export function stackLabels(items, { top, bottom, height, gap }) {
  const pitch = height + gap;
  const capacity = Math.max(0, Math.floor((bottom - top + gap) / pitch));
  const kept = [...items]
    .sort((a, b) => b.priority - a.priority)
    .slice(0, capacity)
    .sort((a, b) => a.lineY - b.lineY);
  if (kept.length === 0) return [];

  // 겹치는 이웃끼리 묶고, 묶음을 원래 위치들의 평균에 둔다
  const groups = [];
  kept.forEach((item, i) => {
    let g = { from: i, size: 1, sum: item.lineY - height / 2 };
    while (groups.length > 0) {
      const prev = groups[groups.length - 1];
      if (prev.sum / prev.size + prev.size * pitch <= g.sum / g.size) break;
      groups.pop();
      // 묶음 안의 k번째는 시작점보다 k*pitch 아래이므로 그만큼 빼고 평균을 낸다
      g = { from: prev.from, size: prev.size + g.size, sum: prev.sum + g.sum - g.size * prev.size * pitch };
    }
    groups.push(g);
  });
  const tops = new Array(kept.length);
  for (const g of groups) {
    for (let k = 0; k < g.size; k += 1) tops[g.from + k] = g.sum / g.size + k * pitch;
  }

  // 위·아래 경계 안으로 밀어 넣기
  for (let i = 0; i < tops.length; i += 1) {
    tops[i] = Math.max(tops[i], i === 0 ? top : tops[i - 1] + pitch);
  }
  for (let i = tops.length - 1; i >= 0; i -= 1) {
    tops[i] = Math.min(tops[i], i === tops.length - 1 ? bottom - height : tops[i + 1] - pitch);
  }
  return kept.map((item, i) => ({ ...item, top: tops[i] }));
}

export function boxesOverlap(a, b, pad = 0) {
  return a.left < b.left + b.w + pad && a.left + a.w + pad > b.left
    && a.top < b.top + b.h + pad && a.top + a.h + pad > b.top;
}

/**
 * 이름표 묶음의 오른쪽 끝 x 를 고른다.
 * labels: [{ top, w }], bars: [{ x, top, bottom, weight }], blocked: 이미 놓인 상자
 */
export function pickColumnRight(labels, { minLeft, maxRight, anchorX, height, barHalf, bars, blocked = [] }) {
  const colW = Math.max(...labels.map((l) => l.w));
  let best = null;
  for (let right = maxRight; right - colW >= minLeft; right -= 4) {
    let cost = Math.abs(right - (anchorX - 10)) * 0.06;
    for (const l of labels) {
      const box = { left: right - l.w, top: l.top, w: l.w, h: height };
      for (const b of bars) {
        if (b.x + barHalf > box.left && b.x - barHalf < right && b.bottom > box.top && b.top < box.top + height) {
          cost += b.weight;
        }
      }
      for (const b of blocked) if (boxesOverlap(box, b, 3)) cost += 1000;
    }
    if (!best || cost < best.cost) best = { right, cost };
  }
  return best ? best.right : Math.min(maxRight, minLeft + colW);
}
