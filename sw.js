// SuperEmma shell service worker: shows pushed notifications, sets the badge, and opens SuperEmma on click.
// ===== Config =====
var EXEC_URL = 'https://script.google.com/macros/s/AKfycbzll3o_7wlJSffe0Q-hUEt5QTrJEgFldumEFxr2Ih_IaiFX3zm-uWQV-ujwjmE8BDdh8A/exec'; // live deployment, never change
var NOTIF_ICON = 'icon-192.png';    // relative to this file
var DRAFT_ICON = 'draft-192.png';   // purple page and pencil, shown on draft alerts (payload.kind 'draft', 2026-12-08)
var DESKTOP_QUERY = 'view=desktop'; // the Mac opens SuperEmma's desktop view directly (its own phone-to-desktop redirect does not run in a tab opened from a notification)
var IS_IPHONE = /iPhone|iPad|iPod/.test(self.navigator.userAgent); // iPhone opens the shell app, the Mac opens /exec in a tab
var SW_VERSION = '2026-12-09b';     // logged on each push, so the console shows which worker is running

self.addEventListener('install', function () { console.log('sw: install'); self.skipWaiting(); }); // debug
self.addEventListener('activate', function (e) { console.log('sw: activate'); e.waitUntil(self.clients.claim()); }); // debug

self.addEventListener('push', function (e) {
  var data = {};
  try { data = e.data ? e.data.json() : {}; } catch (err) { data = { body: e.data ? e.data.text() : '' }; } // plain text fallback
  console.log('sw: push ' + JSON.stringify(data)); // debug
  if (data.web_push === 8030) { console.log('sw: declarative push, leaving it to the system'); return; } // iPhone (2026-12-08): iOS shows it, sets the badge and opens the app on a tap
  var title = data.title || 'SuperEmma';
  var opts = { body: data.body || '', icon: data.icon || (data.kind === 'draft' ? DRAFT_ICON : NOTIF_ICON), data: { threadId: data.threadId || '' } };   // data.icon: the sender's face from the relay (2026-12-07); the Mac shows it at the right of the banner, iPhone ignores it
  var shown = self.registration.showNotification(title, opts)
    .then(function () { console.log('sw: notification shown' + (data.icon ? ' with face' : '')); }) // debug
    .catch(function (err) {
      console.log('sw: showNotification failed ' + err + (data.icon ? ', trying again without the face' : '')); // debug
      if (!data.icon) return;
      opts.icon = NOTIF_ICON;
      return self.registration.showNotification(title, opts).catch(function (e2) { console.log('sw: showNotification failed again ' + e2); }); // debug
    }); // no tag, so macOS shows a new banner each time instead of silently replacing the last one
  var fresh = self.registration.update().then(function () { console.log('sw: update check done (' + SW_VERSION + ')'); }).catch(function (err) { console.log('sw: update check failed ' + err); }); // debug: the Mac rarely opens the shell page, so each push checks for a newer sw.js and the next alert uses it (2026-12-09)
  e.waitUntil(Promise.all([shown, setBadge_(data.count), fresh]));
});

// SuperEmma's hidden badge frame (badge.html, 2026-12-09) sends the unread count while the app is open; the answer goes back on the message port.
self.addEventListener('message', function (e) {
  var d = e.data || {};
  if (d.type !== 'superemma-badge') return;
  var port = e.ports && e.ports[0];
  var answer = function (msg) { console.log('sw: badge message, ' + msg); if (port) port.postMessage(msg); }; // debug
  if (!('setAppBadge' in self.navigator)) { answer('has no badge support'); return; }
  var n = Math.max(0, Math.floor(Number(d.count) || 0));
  e.waitUntil((n > 0 ? self.navigator.setAppBadge(n) : self.navigator.clearAppBadge()).then(function () { answer('set ' + n); }, function (err) { answer('refused (' + err.name + ')'); }));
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
