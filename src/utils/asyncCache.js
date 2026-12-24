/**
 * 짧은 TTL 메모리 캐시 + in-flight 공유 (중복 네트워크 호출 방지)
 *
 * 같은 key 로 요청이 동시에 여러 번 들어오면(예: FullCalendar datesSet 이 연속으로 오거나
 * 여러 훅이 같은 데이터를 조회) 진행 중인 Promise 하나를 그대로 돌려주고,
 * 성공 결과는 ttlMs 동안 재사용합니다. 실패는 캐시하지 않습니다.
 */

/** key -> { promise, value, at, ttlMs } */
const store = new Map();
const MAX_ENTRIES = 200;

function evictOldest() {
  if (store.size <= MAX_ENTRIES) return;
  const oldestKey = store.keys().next().value;
  if (oldestKey !== undefined) store.delete(oldestKey);
}

/**
 * @template T
 * @param {string} key
 * @param {number} ttlMs — 성공 결과 재사용 시간(0 이면 in-flight 공유만)
 * @param {() => Promise<T>|T} loader
 * @param {{ shouldCache?: (value: T) => boolean }} [opts]
 * @returns {Promise<T>}
 */
export function cachedAsync(key, ttlMs, loader, opts = {}) {
  const { shouldCache = () => true } = opts;
  const now = Date.now();
  const hit = store.get(key);
  if (hit) {
    if (hit.promise) return hit.promise;
    if (ttlMs > 0 && now - hit.at < ttlMs) return Promise.resolve(hit.value);
    store.delete(key);
  }

  const entry = { promise: null, value: null, at: 0 };
  let promise;
  try {
    promise = Promise.resolve(loader());
  } catch (e) {
    promise = Promise.reject(e);
  }
  entry.promise = promise.then(
    (value) => {
      if (shouldCache(value)) {
        entry.promise = null;
        entry.value = value;
        entry.at = Date.now();
        store.set(key, entry);
        evictOldest();
      } else {
        store.delete(key);
      }
      return value;
    },
    (err) => {
      store.delete(key);
      throw err;
    },
  );
  store.set(key, entry);
  return entry.promise;
}

/** key 가 prefix 로 시작하는 캐시 항목 제거 */
export function invalidateAsyncCache(prefix) {
  for (const key of [...store.keys()]) {
    if (key.startsWith(prefix)) store.delete(key);
  }
}

/** 전체 캐시 비우기 (테스트·로그아웃 등) */
export function clearAsyncCache() {
  store.clear();
}
