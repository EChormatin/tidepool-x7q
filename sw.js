// SuperEmma shell service worker: shows pushed notifications, sets the badge, and opens SuperEmma on click.
// ===== Config =====
var EXEC_URL = 'https://script.google.com/macros/s/AKfycbzll3o_7wlJSffe0Q-hUEt5QTrJEgFldumEFxr2Ih_IaiFX3zm-uWQV-ujwjmE8BDdh8A/exec'; // live deployment, never change
var NOTIF_ICON = 'icon-192.png';    // relative to this file
var DRAFT_ICON = 'draft-192.png';   // purple page and pencil, shown on draft alerts (payload.kind 'draft', 2026-12-08)
var DESKTOP_QUERY = 'view=desktop'; // the Mac opens SuperEmma's desktop view directly (its own phone-to-desktop redirect does not run in a tab opened from a notification)
var IS_IPHONE = /iPhone|iPad|iPod/.test(self.navigator.userAgent); // iPhone opens the shell app, the Mac opens /exec in a tab
var BADGE_KIND = 'badge';           // payload.kind of a badge-only push (Push.gs pushBadgeToIcons_, 2026-12-12): set the icon number, show nothing that stays
var BADGE_TAG = 'superemma-badge';  // tag of its notification, so it can be found and closed
var BADGE_CLOSE_MS = [0, 600];      // waits before each pass that closes that notification (the second pass catches one that was not up yet)
var CODE_KIND = 'code';             // payload.kind of a verification code alert (CodeAlerts.gs, 2026-12-30): a click on the Mac copies the code (COPY_PAGE opens only when the extension is off)
var COPY_PAGE = 'copy.html';        // relative to this file
var COPY_ASK = 'https://superemma.invalid/copy?c=';   // answered only by the SuperEmma keys extension
var SW_VERSION = '2026-12-30b';     // logged on each push, so the console shows which worker is running
var CONFIG_CACHE = 'superemma-config';  // cache holding the relay address and secret from the last open (2026-12-21), so a tap can reach the relay after the worker restarts
var CONFIG_KEY = 'relay-config.json';   // its entry name (never fetched from the site)

self.addEventListener('install', function () { console.log('sw: install'); self.skipWaiting(); }); // debug
self.addEventListener('activate', function (e) { console.log('sw: activate'); e.waitUntil(self.clients.claim()); }); // debug

self.addEventListener('push', function (e) {
  var data = {};
  try { data = e.data ? e.data.json() : {}; } catch (err) { data = { body: e.data ? e.data.text() : '' }; } // plain text fallback
  console.log('sw: push ' + JSON.stringify(data)); // debug
  if (data.web_push === 8030) { console.log('sw: declarative push, leaving it to the system'); return; } // iPhone (2026-12-08): iOS shows it, sets the badge and opens the app on a tap
  if (data.kind === BADGE_KIND) {                      // icon number only: iOS drops the subscription after pushes that show nothing, so a silent notification is shown and closed at once
    e.waitUntil(Promise.all([badgeOnly_(data), setBadge_(data.count), self.registration.update().catch(function (err) { console.log('sw: update check failed ' + err); })])); // debug
    return;
  }
  var title = data.title || 'SuperEmma';
  var opts = { body: data.body || '', icon: data.icon || (data.kind === 'draft' ? DRAFT_ICON : NOTIF_ICON), data: { threadId: data.threadId || '', code: data.kind === CODE_KIND ? String(data.code || '') : '' } };   // data.icon: the sender's face from the relay (2026-12-07); the Mac shows it at the right of the banner, iPhone ignores it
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

// On open, the shell page (index.html) hands the relay work here and navigates to SuperEmma at once (2026-12-21): this worker
// outlives the page, so the subscription check and the badge refresh run while SuperEmma loads instead of before it.
self.addEventListener('message', function (e) {
  var d = e.data || {};
  if (d.type !== 'superemma-upkeep') return;
  console.log('sw: upkeep for ' + d.device + ' (' + SW_VERSION + ')'); // debug
  var saveCfg = caches.open(CONFIG_CACHE).then(function (c) { return c.put(CONFIG_KEY, new Response(JSON.stringify({ worker: d.worker, secret: d.secret }))); }).catch(function (err) { console.log('sw: config not saved ' + err); }); // debug
  e.waitUntil(Promise.all([saveCfg, upkeep_(d).catch(function (err) { console.log('sw: upkeep failed ' + err); })])); // debug
});

function upkeep_(d) {
  function relay(method, path, body) {
    return fetch(d.worker + path, { method: method, headers: { 'Content-Type': 'application/json', 'X-SuperEmma-Secret': d.secret }, body: body ? JSON.stringify(body) : undefined })
      .then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error(j.error || ('HTTP ' + r.status)); return j; }); });
  }
  var badge = relay('GET', '/count')
    .then(function (j) { console.log('sw: open badge ' + j.count); return setBadge_(j.count); }) // debug
    .catch(function (err) { console.log('sw: open badge refresh failed ' + err); }); // debug
  var sub = self.registration.pushManager.getSubscription().then(function (s) {
    if (s && d.key && !sameKey_(s.options && s.options.applicationServerKey, d.key)) { console.log('sw: subscription has an old key, renewing'); return s.unsubscribe().then(function () { return null; }); } // debug
    return s;
  }).then(function (s) {
    return s || self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes_(d.key) });
  }).then(function (s) {
    var j = s.toJSON();
    if (j.endpoint === d.lastEndpoint) { console.log('sw: relay already has this subscription'); return; } // debug
    console.log('sw: sending subscription to relay'); // debug. This worker cannot update the page's saved endpoint, so after a renewal the POST repeats on each open (a harmless upsert) until the setup panel is opened
    return relay('POST', '/subscription', { device: d.device, subscription: j });
  }).catch(function (err) { console.log('sw: open subscription upkeep failed ' + err); }); // debug
  return Promise.all([badge, sub]);
}

function keyBytes_(b64u) {
  var s = atob(b64u.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((b64u.length + 3) % 4));
  return Uint8Array.from(s, function (c) { return c.charCodeAt(0); });
}
function sameKey_(buf, b64u) {
  if (!buf) return false;
  var a = new Uint8Array(buf), b = keyBytes_(b64u);
  return a.length === b.length && a.every(function (x, i) { return x === b[i]; });
}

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

function badgeOnly_(data) {
  var closeAll = function (ms) {
    return new Promise(function (done) { setTimeout(done, ms); })
      .then(function () { return self.registration.getNotifications({ tag: BADGE_TAG }); })
      .then(function (list) { list.forEach(function (n) { n.close(); }); console.log('sw: badge-only, closed ' + list.length + ' after ' + ms + ' ms'); }); // debug
  };
  return self.registration.showNotification(data.title || 'SuperEmma', { body: data.body || '', icon: NOTIF_ICON, tag: BADGE_TAG, silent: true, data: { threadId: '' } })
    .then(function () { return BADGE_CLOSE_MS.reduce(function (p, ms) { return p.then(function () { return closeAll(ms); }); }, Promise.resolve()); })
    .catch(function (err) { console.log('sw: badge-only failed ' + err); }); // debug
}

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
                         : EXEC_URL + '?' + DESKTOP_QUERY + (thread ? '&thread=' + encodeURIComponent(thread) + '&from=alert' : '');   // desktop view in a new Chrome tab; from=alert lets the SuperEmma keys extension move it into the tab already open (2026-12-29)
  var code = (e.notification.data && e.notification.data.code) || '';
  if (!IS_IPHONE && code) {                            // 2026-12-30 (Emma): copies with no page opened. The SuperEmma keys extension (1.4) answers COPY_ASK and puts the code on the clipboard
    e.waitUntil(copyByExtension_(code).then(function (ok) {
      console.log('sw: code ' + (ok ? 'handed to the extension' : 'has no extension to copy it, opening the copy page')); // debug
      if (!ok) return self.clients.openWindow(self.registration.scope + COPY_PAGE + '?n=' + Date.now() + '#c=' + encodeURIComponent(code) + '&t=' + encodeURIComponent(thread));
    }));
    return;
  }
  if (!IS_IPHONE) { e.waitUntil(self.clients.openWindow(target)); return; }
  // iPhone and iPad (2026-12-21): opening a page reloaded the whole app even when it was open. The thread goes to the relay instead,
  // and iOS just brings the app forward; SuperEmma (MailTabs.html mtTapCheck_) picks it up there and opens the email in place.
  if (!thread) { console.log('sw: no thread, just bringing the app forward'); return; } // debug
  e.waitUntil(saveTap_(thread).then(function (ok) {
    if (ok) return;
    console.log('sw: tap not saved, opening the app with the thread instead'); // debug
    return self.clients.openWindow(target);
  }));
});

function copyByExtension_(code) {                      // the address does not exist, so without the extension this fails at once and nothing is sent anywhere
  return fetch(COPY_ASK + encodeURIComponent(code), { mode: 'no-cors', cache: 'no-store' }).then(function () { return true; }, function () { return false; });
}

function saveTap_(thread) {
  return caches.open(CONFIG_CACHE).then(function (c) { return c.match(CONFIG_KEY); })
    .then(function (r) { return r ? r.json() : null; })
    .then(function (cfg) {
      if (!cfg || !cfg.worker || !cfg.secret) { console.log('sw: no relay config yet'); return false; } // debug
      return fetch(cfg.worker + '/tap', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-SuperEmma-Secret': cfg.secret }, body: JSON.stringify({ thread: thread }) })
        .then(function (res) { console.log('sw: tap saved at relay, HTTP ' + res.status); return res.ok; }); // debug
    })
    .catch(function (err) { console.log('sw: tap save failed ' + err); return false; }); // debug
}
