// SuperEmma shell service worker: shows pushed notifications, sets the badge, and opens SuperEmma on click.
// ===== Config =====
var EXEC_URL = 'https://script.google.com/macros/s/AKfycbzll3o_7wlJSffe0Q-hUEt5QTrJEgFldumEFxr2Ih_IaiFX3zm-uWQV-ujwjmE8BDdh8A/exec'; // live deployment, never change
var NOTIF_ICON = 'icon-192.png';    // relative to this file
var DESKTOP_QUERY = 'view=desktop'; // the Mac opens SuperEmma's desktop view directly (its own phone-to-desktop redirect does not run in a tab opened from a notification)
var IS_IPHONE = /iPhone|iPad|iPod/.test(self.navigator.userAgent); // iPhone opens the shell app, the Mac opens /exec in a tab

self.addEventListener('install', function () { console.log('sw: install'); self.skipWaiting(); }); // debug
self.addEventListener('activate', function (e) { console.log('sw: activate'); e.waitUntil(self.clients.claim()); }); // debug

self.addEventListener('push', function (e) {
  var data = {};
  try { data = e.data ? e.data.json() : {}; } catch (err) { data = { body: e.data ? e.data.text() : '' }; } // plain text fallback
  console.log('sw: push ' + JSON.stringify(data)); // debug
  var shown = self.registration.showNotification(data.title || 'SuperEmma', {
    body: data.body || '', icon: NOTIF_ICON, data: { threadId: data.threadId || '' }
  }).then(function () { console.log('sw: notification shown'); }) // debug
    .catch(function (err) { console.log('sw: showNotification failed ' + err); }); // no tag, so macOS shows a new banner each time instead of silently replacing the last one
  e.waitUntil(Promise.all([shown, setBadge_(data.count)]));
});

function setBadge_(count) {
  if (count === undefined || count === null || !('setAppBadge' in self.navigator)) return Promise.resolve(); // no count sent, or no badge support
  var n = Number(count) || 0;
  console.log('sw: badge ' + n); // debug
  return (n > 0 ? self.navigator.setAppBadge(n) : self.navigator.clearAppBadge()).catch(function (err) { console.log('sw: badge failed ' + err); }); // debug
}

self.addEventListener('notificationclick', function (e) {
  var thread = (e.notification.data && e.notification.data.threadId) || ''; // empty for test notifications
  console.log('sw: notificationclick thread=' + thread); // debug
  e.notification.close();
  var target = IS_IPHONE ? self.registration.scope + (thread ? '?thread=' + encodeURIComponent(thread) : '') // stays inside the Home Screen app, which forwards to SuperEmma
                         : EXEC_URL + '?' + DESKTOP_QUERY + (thread ? '&thread=' + encodeURIComponent(thread) : '');   // desktop view in a new Chrome tab
  e.waitUntil(self.clients.openWindow(target));
});
