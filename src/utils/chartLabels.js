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

/**
 * 이름표 하나를 anchor 가까이에 두되, 봉과 이미 놓인 상자를 가리지 않는 빈자리를 고른다.
 * bounds: { left, right, top, bottom }, bars: [{ x, top, bottom, weight }], blocked: 이미 놓인 상자
 * → { left, top }
 */
export function pickClearSpot({ w, h, anchorX, anchorY, bounds, barHalf, bars, blocked = [] }) {
  let best = null;
  const maxLeft = Math.max(bounds.left, bounds.right - w);
  const maxTop = Math.max(bounds.top, bounds.bottom - h);
  // 가까운 자리부터 살펴야 먼 자리를 일찍 건너뛸 수 있다
  const near = (from, to, target) => {
    const list = [];
    for (let v = from; v <= to; v += 6) list.push(v);
    return list.sort((a, b) => Math.abs(a - target) - Math.abs(b - target));
  };
  const lefts = near(bounds.left, maxLeft, anchorX - w / 2);
  for (const top of near(bounds.top, maxTop, anchorY - h / 2)) {
    for (const left of lefts) {
      const box = { left, top, w, h };
      const dx = Math.max(left - anchorX, 0, anchorX - (left + w));
      const dy = Math.max(top - anchorY, 0, anchorY - (top + h));
      let cost = Math.hypot(dx, dy) * 0.25;
      if (best && cost >= best.cost) continue;
      for (const b of blocked) if (boxesOverlap(box, b, 3)) cost += 1000;
      for (const b of bars) {
        if (b.x + barHalf > left - 2 && b.x - barHalf < left + w + 2 && b.bottom > top - 2 && b.top < top + h + 2) {
          cost += b.weight;
        }
      }
      // 이름표와 구간을 잇는 선이 봉을 가로지르는 자리도 피한다
      const fromY = top > anchorY ? anchorY : top + h;
      const toY = top > anchorY ? top : anchorY;
      const linkX = Math.min(Math.max(anchorX, left + 4), left + w - 4);
      if (toY > fromY) {
        for (const b of bars) {
          if (b.x > Math.min(linkX, anchorX) - 4 && b.x < Math.max(linkX, anchorX) + 4 && b.bottom > fromY && b.top < toY) cost += 8;
        }
      }
      if (!best || cost < best.cost) best = { left, top, cost };
    }
  }
  return best ? { left: best.left, top: best.top } : { left: bounds.left, top: bounds.top };
}
