/* MoneyCal 서비스 워커 — 웹 푸시(모의매매 알림) 수신용
 *
 * 이 파일은 빌드 없이 그대로 배포되는 정적 파일입니다.
 * `/push.html` 에서 등록하며, 푸시가 오면 알림을 띄우고 클릭 시 알림 내용의 url로 이동합니다.
 * 푸시 본문(JSON): { title, body, url, tag }
 */

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

function parsePushPayload(event) {
  const fallback = { title: '머니캘 알림', body: '', url: './', tag: 'moneycal' };
  if (!event.data) return fallback;
  try {
    const data = event.data.json();
    return { ...fallback, ...data };
  } catch (e) {
    try {
      return { ...fallback, body: event.data.text() };
    } catch (e2) {
      return fallback;
    }
  }
}

self.addEventListener('push', (event) => {
  const payload = parsePushPayload(event);
  const options = {
    body: payload.body || '',
    icon: './icon-192.png',
    badge: './icon-192.png',
    tag: payload.tag || 'moneycal',
    renotify: true,
    requireInteraction: false,
    data: { url: payload.url || './' },
  };
  event.waitUntil(
    self.registration
      .showNotification(payload.title || '머니캘 알림', options)
      .catch(() => self.registration.showNotification('머니캘 알림', { body: payload.body || '' })),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  const targetUrl = new URL(data.url || './', self.registration.scope).href;
  event.waitUntil(
    (async () => {
      const clientList = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const client of clientList) {
        if (client.url.startsWith(self.registration.scope)) {
          await client.focus();
          if ('navigate' in client) {
            try {
              await client.navigate(targetUrl);
            } catch (e) {
              /* 무시 */
            }
          }
          return;
        }
      }
      await self.clients.openWindow(targetUrl);
    })(),
  );
});
