// Owner: Time And Time Studio
// Date: 2026-09-22 21:30 +0700

// Spotify now-playing for the bottom status bar — plus playback
// controls (play-pause / next) via the Player API.
// OAuth 2.0 Authorization Code with PKCE — runs fully in the browser,
// no server secrets.
//
// Flow: everything the user sees stays at http://localhost (dialog,
// verifier, tokens). Spotify banned the "localhost" alias as a redirect
// URI, so the OAuth callback lands on http://127.0.0.1 first — a tiny
// snippet in index.html relays ?code= straight back to localhost before
// that page even paints, and the exchange runs here where the PKCE
// verifier lives. Public deployments (non-loopback) never leave their
// origin: redirect_uri defaults to location.origin there.
//
// Status states drive one click handler on the song label:
//   disconnected/cancelled → start connect | playing → open the track |
//   nothing/retry → open Spotify / retry read |
//   premium/reconnect/failed/nodevice → help overlay with
//   step-by-step fix instructions (the label never jumps to
//   open.spotify.com while in an error state).
//
// Controls need scope user-modify-playback-state, an active Spotify
// device, and Premium — 403/404 answers route into the same overlay.
(async function () {
  'use strict';
  await window.TmgJsonState.ready;

  const AUTH_KEY = 'tmg-spotify-auth';
  const CLIENT_KEY = 'tmg-spotify-client-id';
  const VERIFIER_KEY = 'tmg-spotify-verifier';
  const REDIRECT_KEY = 'tmg-spotify-redirect';
  // Next-gate memory across reloads: { b: nextBlocked }.
  const VOL_KEY = 'tmg-spotify-volume';
  const NEXT_KEY = 'tmg-spotify-next';
  // recently-played is the no-Premium fallback for /me/player reads;
  // modify-playback-state powers the play/next buttons and device
  // transfer; read-playback-state lists Connect devices; streaming is
  // the Web Playback SDK (in-browser player); library scopes drive the
  // Favorite button (PUT /me/library, GET /me/library/contains) and
  // playlist scopes list playlists in the Music dialog.
  // user-read-email + user-read-private are mandatory for the Web
  // Playback SDK — without them its check_scope probe answers 403 and
  // the "ready" event (hence the auto device select) never fires.
  const SCOPE = 'user-read-currently-playing user-read-recently-played user-read-playback-state user-modify-playback-state streaming user-library-read user-library-modify playlist-read-private playlist-read-collaborative playlist-modify-public playlist-modify-private user-read-email user-read-private';

  // Does the granted scope cover everything the app now asks for?
  // A session with no stored scope predates scope tracking and is
  // missing the two SDK scopes above — it must sign in again.
  function scopeCovers(known) {
    if (!known) return false;
    const have = known.split(/\s+/);
    return SCOPE.split(/\s+/).every(s => have.indexOf(s) >= 0);
  }
  const POLL_MS = 15000;
  const LOGIN_WATCH_S = 180; // how long the staying tab waits for the new
                             // sign-in tab to hand the tokens back

  let pollTimer = null;
  let loginWatch = null;     // pending sign-in watcher (see watchSignin)
  let loginTab = null;       // window handle of the open sign-in tab
  let statusState = '';      // what the song label is currently showing
  let nowGen = 0;            // now-playing generation — only the newest
                              // fetchPlaying / SDK tick may write the label
                              // (out-of-order HTTP replies cause flicker)
  let bootReady = false;     // first init fetch settled — Music may open
  let isPlaying = false;     // drives the play/pause icon toggle
  let lastCommand = null;    // 'play' | 'pause' | 'next'
  let lastError = '';        // raw Spotify message for the help overlay
  let favVersion = 0;        // bumped by track changes and clicks — any
                              // library `contains` reply tagged with an
                              // older version is stale and gets dropped
  let flashFavTimer = 0;     // one pending Favorite-tooltip restore
  let favUriCache = '';      // track URI whose library state we know
  // ---- Next / Play / Music unlock order -------------------------------
  // Boot: Next first. Only after Next is unlocked → Play + Music together.
  let nextBlocked = false;
  let nextReady = false;      // boot settled — Next may light up
  let playReady = false;      // set only after Next has actually unlocked
  let queueAt = 0;           // throttle for GET /me/player/queue
  let favSaved = false;      // that track is in Your Library
  let favCache = {};         // uri → saved — known answers survive
  let favReady = false;      // login+device+Saved check done — clickable
                              // transient clears (no Favorite → Saved flash)
  let emptySince = 0;        // when Spotify first reported "no track"
                              // while one was showing; the view survives
                              // this grace period (transfer/SDK-reconnect
                              // lag) instead of vanishing on every pause
  let deviceSelected = false; // an active playback device is known —
                              // gates the Music button (Spotify's play
                              // endpoint404s without one)
  let pendingState = null;    // { playing, until } — optimistic play/
                              // pause window; server-side state lags a
                              // beat behind the command, and a stale
                              // answer inside this window must not
                              // flip the label/icon back (flicker)
  let pendingNext = null;     // { prevUri, until } — after ⏭, drop
                              // fetchPlaying answers that still show
                              // the pre-skip track (server lag), which
                              // is what made the label flicker old→new
  let favLockTimer = 0;       // safety re-check if a track-change lock
                              // never sees a new URI (failed ⏭ / lag)

  function el() { return document.getElementById('status-spotify'); }
  function clientId() { return window.TmgJsonState.getItem(CLIENT_KEY) || ''; }

  function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  // Loopback is normalized to the 127.0.0.1 literal — Spotify rejects
  // the "localhost" alias. Public deployments keep their own origin.
  // No trailing slash at the root — the dashboard message shows this
  // exact string and Spotify matches the redirect_uri verbatim.
  function defaultRedirectUri() {
    const path = location.pathname.replace(/\/$/, '');
    if (loopbackHost()) {
      return 'http://127.0.0.1' + (location.port ? ':' + location.port : '') + path;
    }
    return location.origin + path;
  }

  function loopbackHost() {
    const h = location.hostname;
    return h === 'localhost' || h === '127.0.0.1' || h === '::1' || h === '[::1]';
  }

  function redirectUri() {
    return window.TmgJsonState.getItem(REDIRECT_KEY) || defaultRedirectUri();
  }

  // Older builds let a "localhost" / "::1" value land in the override —
  // Spotify rejects loopback aliases outright (they can never match the
  // dashboard), so drop them — and any unparseable junk — before it can
  // poison the authorize request with "redirect_uri: Not matching
  // configuration".
  try {
    const ov = window.TmgJsonState.getItem(REDIRECT_KEY);
    if (ov) {
      const oh = new URL(ov).hostname;
      if (oh === 'localhost' || oh === '::1' || oh === '[::1]') {
        window.TmgJsonState.removeItem(REDIRECT_KEY);
      }
    }
  } catch (e) {
    try { window.TmgJsonState.removeItem(REDIRECT_KEY); } catch (e2) {}
  }

  // '' = valid. Loopback may be http; anything else must be https.
  function validateRedirect(uri) {
    let u;
    try {
      u = new URL(uri);
    } catch (e) {
      return 'Enter a valid redirect URI, e.g. http://127.0.0.1:8652';
    }
    if (u.hostname === 'localhost') {
      return 'Spotify no longer allows "localhost" — use http://127.0.0.1 instead.';
    }
    if (u.protocol === 'https:') return '';
    if (u.protocol === 'http:' &&
        (u.hostname === '127.0.0.1' || u.hostname === '::1' || u.hostname === '[::1]')) {
      return '';
    }
    return 'Non-loopback redirect URIs must use https://';
  }

  function readAuth() {
    try { return JSON.parse(window.TmgJsonState.getItem(AUTH_KEY) || 'null'); } catch (e) { return null; }
  }
  function writeAuth(a) {
    try { window.TmgJsonState.setItem(AUTH_KEY, JSON.stringify(a)); } catch (e) {}
  }
  function saveNextGate() {
    try {
      window.TmgJsonState.setItem(NEXT_KEY, JSON.stringify({ b: nextBlocked }));
    } catch (e) {}
  }
  function loadNextGate() {
    try {
      const g = JSON.parse(window.TmgJsonState.getItem(NEXT_KEY) || 'null');
      // Older builds stored { u, b } — only the flag matters now.
      nextBlocked = !!(g && g.b);
    } catch (e) {
      nextBlocked = false;
    }
  }
  // Volume 0-100 — survives reloads so the slider starts where the
  // listener left it and the SDK player is created at that level.
  function readVolume() {
    const v = parseFloat(window.TmgJsonState.getItem(VOL_KEY));
    return isFinite(v) && v >= 0 && v <= 100 ? v : 50;
  }
  function saveVolume(v) {
    try { window.TmgJsonState.setItem(VOL_KEY, String(v)); } catch (e) {}
  }
  function clearAuth() {
    try { window.TmgJsonState.removeItem(AUTH_KEY); } catch (e) {}
    try { window.TmgJsonState.removeItem(NEXT_KEY); } catch (e) {}
    stopPoll();
    disconnectWebPlayer();   // in-browser player dies with the session
    deviceSelected = false;
    bootReady = false;
    nextReady = false;
    playReady = false;
    favCache = {};
    favUriCache = '';
    favSaved = false;
    favReady = false;
    favVersion++;            // in-flight checks can no longer apply
    clearTimeout(favLockTimer);
    emptySince = 0;
    nowGen++;                // drop any in-flight now-playing reply
    nextBlocked = false;       // next gate restarts with the session
    setNextBlocked(false);
    updateFavBtn();
    updateControls();
  }

  // Controls are visible only while connected and in a state where a
  // command makes sense; error states hide them (the label opens the
  // help overlay instead).
  function updateControls() {
    const auth = !!readAuth();
    const c = document.getElementById('spotify-controls');
    if (c) {
      const show = !!auth &&
        (statusState === 'playing' || statusState === 'nothing' || statusState === 'nodevice');
      c.style.display = show ? 'flex' : 'none';
      c.classList.toggle('playing', isPlaying);
      // Order: resolve Next first — Play + Music unlock only after
      // Next is actually clickable. playReady is NOT flipped here in
      // the same pass (that would unlock all three at once); the boot
      // sequence and setNextBlocked open Play/Music one beat later.
      const next = document.getElementById('spotify-next');
      const nextOk = !!(auth && nextReady && !nextBlocked);
      const play = document.getElementById('spotify-play');
      if (play) {
        // Must clear the native disabled property too — HTML starts
        // with disabled="" and classList alone never unblocks a button.
        const playOk = auth && playReady;
        play.disabled = !playOk;
        play.classList.toggle('disabled', !playOk);
        play.setAttribute('aria-disabled', playOk ? 'false' : 'true');
        play.setAttribute('data-tip', !playOk
          ? 'Loading'
          : (isPlaying ? 'Pause' : 'Play'));
      }
      if (next) {
        next.disabled = !nextOk;
        next.classList.toggle('disabled', !nextOk);
        next.setAttribute('aria-disabled', nextOk ? 'false' : 'true');
        if (!nextOk) {
          next.setAttribute('data-tip',
            !auth || !nextReady
              ? 'Loading'
              : 'No next track yet — Spotify takes over when this one ends');
        } else {
          next.setAttribute('data-tip', 'Next track');
        }
      }
      // Device + volume follow the exact same lock as Play — both stay
      // inert until the boot sequence flips playReady, then light up
      // together with it.
      const dev = document.getElementById('spotify-device');
      if (dev) {
        const devOk = auth && playReady;
        dev.disabled = !devOk;
        dev.classList.toggle('disabled', !devOk);
        dev.setAttribute('aria-disabled', devOk ? 'false' : 'true');
      }
      const vol = document.getElementById('spotify-volume');
      if (vol) {
        const volOk = auth && playReady;
        vol.disabled = !volOk;
        vol.classList.toggle('disabled', !volOk);
      }
    }
    // Log out exists whenever a session does — including error
    // states, so a wrong account can be swapped without the overlay.
    // Favorite shows with the session too; a click with no track just
    // explains there is nothing to save yet.
    const lo = document.getElementById('spotify-logout');
    if (lo) lo.style.display = auth ? 'flex' : 'none';
    const mus = document.getElementById('spotify-music');
    if (mus) {
      mus.style.display = auth ? 'flex' : 'none';
      // Same gate as Play: unlocks only after Next has unlocked.
      const can = auth && playReady;
      mus.disabled = !can;
      mus.classList.toggle('disabled', !can);
      mus.setAttribute('aria-disabled', can ? 'false' : 'true');
      mus.setAttribute('data-tip', can
        ? 'Search, favorites and playlists'
        : 'Loading');
    }
    const fav = document.getElementById('spotify-fav');
    // Visible the moment a session exists — never before the first
    // Saved-state check. Loading/disabled always owned by updateFavBtn().
    if (fav) {
      fav.style.display = auth ? 'flex' : 'none';
      updateFavBtn();
    }
    // Song name dims with Play/Music while locked (loading / queue
    // gate) and clears the moment they unlock together.
    const status = el();
    if (status) status.classList.toggle('dim', !(auth && playReady));
  }

  function setLabel(text, tip, active, state) {
    const e = el();
    statusState = state || '';
    if (e) {
      // Write only what changed — every redundant DOM write during the
      // play/pause bursts is a repaint opportunity (flicker).
      if (e.textContent !== text) e.textContent = text;
      const wantTip = tip || null;
      if ((e.getAttribute('data-tip') || null) !== wantTip) {
        if (tip) e.setAttribute('data-tip', tip);
        else e.removeAttribute('data-tip');
      }
      e.classList.toggle('active', !!active);
      e.classList.toggle('clickable', isClickableState(statusState));
    }
    updateControls();
  }

  // Keep the current label text but re-route the click (and tooltip)
  // into the help overlay — used by playback-command failures.
  function overrideState(state, tip) {
    statusState = state;
    const e = el();
    if (e && tip) e.setAttribute('data-tip', tip);
    if (e) e.classList.toggle('clickable', isClickableState(state));
    updateControls();
  }

  // Click does something only for connect / help / retry states —
  // playing/nothing/loading never open.spotify.com (label is not a link).
  function isClickableState(state) {
    return state === 'premium' || state === 'reconnect' ||
      state === 'failed' || state === 'nodevice' ||
      state === 'retry' || state === 'disconnected' ||
      state === 'cancelled';
  }

  // Force Favorite → Loading immediately when the user starts a track
  // change (⏭ / Music list) so the old Saved/Favorite never stays up
  // while Spotify is still switching. A safety timer re-checks the
  // on-screen track if the URI never changes (failed command / lag).
  function lockFavForTrackChange() {
    clearTimeout(favLockTimer);
    favReady = false;
    favVersion++;
    updateFavBtn();
    favLockTimer = setTimeout(() => {
      favLockTimer = 0;
      if (favReady) return;
      if (favUriCache) {
        const v = ++favVersion;
        checkFavState(favUriCache, v);
      } else if (bootReady) {
        favReady = true;
        updateFavBtn();
      }
    }, 4000);
  }

  function setTrackUrl(url, uri) {
    const e = el();
    const u = url || '';
    const t = (u && uri) ? uri : '';
    if (e) { e.dataset.trackUrl = u; e.dataset.trackUri = t; }
    // Empty answers only clear the label above — the remembered track
    // (and with it the Favorite button) survives "Nothing playing"
    // wipes, so the button never blinks out during reconnect bursts.
    // Only a NEW track moves the Favorite state, and moving it kills
    // any `contains` reply still on the wire.
    if (t && t !== favUriCache) {
      clearTimeout(favLockTimer);
      favUriCache = t;
      favVersion++;
      // Forced Loading — only a network `contains` array unlocks.
      favReady = false;
      updateFavBtn();
      updateControls();
      checkFavState(t, favVersion);
    } else if (!favReady && t) {
      // Forced lock (⏭ / Music) but Spotify still reports the same
      // track — re-ask so the button cannot stick on Loading.
      clearTimeout(favLockTimer);
      checkFavState(t, favVersion);
      updateFavBtn();
    } else {
      // Same track (or cleared) — keep disabled state in sync.
      updateFavBtn();
    }
    if (t) emptySince = 0;         // a track on screen ends the empty run
    updateControls();
  }

  // Spotify reported "no track" — true when the view may be wiped.
  // While a song is on screen, empty answers arrive in bursts around
  // play/pause (device-transfer and SDK-reconnect lag), so the view
  // survives a short grace period instead of disappearing for a beat.
  // Re-checked every 2s; wipes only once the emptiness is older than 4s.
  function emptyConfirmed() {
    if (!favUriCache) return true;          // nothing shown to protect
    const now = Date.now();
    if (!emptySince) emptySince = now;
    if (now - emptySince < 4000) {
      setTimeout(() => fetchPlaying(true), 2000);
      return false;
    }
    return true;
  }

  // True when fetchPlaying's item is the same URI we just skipped away
  // from — stale server lag; applying it would flicker the label back.
  function isStaleNextAnswer(uri) {
    if (!pendingNext) return false;
    if (Date.now() >= pendingNext.until) { pendingNext = null; return false; }
    if (uri && uri !== pendingNext.prevUri) { pendingNext = null; return false; }
    return !!(uri && uri === pendingNext.prevUri);
  }

  function requireReconnect() {
    clearAuth();
    setLabel('Spotify', 'Spotify permissions changed — click for help', false, 'reconnect');
    setTrackUrl('');
  }

  function clip(text, max) {
    return text.length > max ? text.slice(0, max - 3) + '...' : text;
  }

  // ---- PKCE helpers --------------------------------------------------
  function b64url(bytes) {
    let s = '';
    for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function randomString(byteLength) {
    const arr = new Uint8Array(byteLength);
    crypto.getRandomValues(arr);
    return b64url(arr);
  }

  async function sha256b64url(text) {
    const data = new TextEncoder().encode(text);
    const hash = await crypto.subtle.digest('SHA-256', data);
    return b64url(new Uint8Array(hash));
  }

  function tokenRequest(params) {
    return fetch('https://accounts.spotify.com/api/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(params).toString()
    });
  }

  async function exchangeCode(code, verifier) {
    const res = await tokenRequest({
      grant_type: 'authorization_code',
      code: code,
      redirect_uri: redirectUri(),
      client_id: clientId(),
      code_verifier: verifier
    });
    if (!res.ok) throw new Error('token endpoint ' + res.status);
    const j = await res.json();
    writeAuth({
      access: j.access_token,
      refresh: j.refresh_token || '',
      expiresAt: Date.now() + Math.max(30, (j.expires_in || 3600) - 60) * 1000,
      scope: j.scope || SCOPE    // granted scope — drives the init check
    });
  }

  async function refreshAuth() {
    const auth = readAuth();
    if (!auth || !auth.refresh) return false;
    const res = await tokenRequest({
      grant_type: 'refresh_token',
      refresh_token: auth.refresh,
      client_id: clientId()
    });
    if (!res.ok) return false;
    const j = await res.json();
    writeAuth({
      access: j.access_token,
      refresh: j.refresh_token || auth.refresh,
      expiresAt: Date.now() + Math.max(30, (j.expires_in || 3600) - 60) * 1000,
      // Do not fall back to SCOPE here: a refresh never widens the grant —
      // claiming scopes the old token lacks would skip the reconnect gate
      // and turn into silent 403s (e.g. playlist create).
      scope: j.scope || auth.scope
    });
    return true;
  }

  async function errorBodyMessage(res) {
    try {
      const body = await res.json();
      return (body && body.error && body.error.message) || '';
    } catch (e) {
      return '';
    }
  }

  // ---- Now playing ---------------------------------------------------
  // Fallback for endpoints that refuse the live playback read: the most
  // recent track from /me/player/recently-played (needs no Premium).
  // Returns { ok, scopeError, msg }.
  async function fetchLastPlayed(auth) {
    let res;
    try {
      res = await fetch('https://api.spotify.com/v1/me/player/recently-played?limit=1', {
        headers: { Authorization: 'Bearer ' + auth.access }
      });
    } catch (e) {
      return { ok: false };
    }
    if (!res.ok) {
      const msg = await errorBodyMessage(res);
      return {
        ok: false,
        scopeError: res.status === 403 && /scope/i.test(msg),
        msg: msg
      };
    }
    const j = await res.json();
    const play = j && j.items && j.items[0];
    const track = play && play.track;
    if (!track) {
      isPlaying = false;
      setLabel('Nothing playing', 'No playback on Spotify', true, 'nothing');
      setTrackUrl('');
      return { ok: true };
    }
    // Nothing live for a long time → treat as nothing playing.
    const age = Date.now() - Date.parse(play.played_at);
    if (isFinite(age) && age > (track.duration_ms || 0) + 10 * 60 * 1000) {
      isPlaying = false;
      setLabel('Nothing playing', 'No playback on Spotify', true, 'nothing');
      setTrackUrl('');
      return { ok: true };
    }
    const artists = (track.artists || []).map(a => a.name).join(', ');
    isPlaying = true;   // the last-played track is recent enough to look live
    setLabel(track.name + (artists ? ' — ' + artists : ''),
      'Last played on Spotify', true, 'playing');
    setTrackUrl(track.external_urls && track.external_urls.spotify ? track.external_urls.spotify : '',
      track.uri || '');
    return { ok: true };
  }

  // 403 from /me/player/* (read): the body says why; every branch ends
  // in a state whose click opens the help overlay.
  async function handleForbidden(res, auth) {
    const msg = await errorBodyMessage(res);
    lastError = msg;
    if (/scope/i.test(msg)) {           // token predates a scope change
      requireReconnect();
      return;
    }
    if (!/premium/i.test(msg)) {
      const fb = await fetchLastPlayed(auth);
      if (fb.ok) return;
      if (fb.scopeError) {              // fallback scope missing too
        requireReconnect();
        return;
      }
    }
    // Every other 403 reads as "Premium required" — the Feb/Mar 2026
    // Dev Mode rule (app owner without Premium blocks all API calls of
    // their own app) or a generic one; nothing client-side bypasses it.
    isPlaying = false;
    setLabel('Premium required',
      '403: ' + clip(msg, 90) + ' — click for fix instructions', true, 'premium');
    setTrackUrl('');
  }

  async function fetchPlaying(retry) {
    const gen = ++nowGen;          // newest reader wins — no label flicker
    const stale = () => gen !== nowGen;
    let auth = readAuth();
    if (!auth || !auth.access) return;

    if (auth.expiresAt && Date.now() >= auth.expiresAt) {
      if (!(await refreshAuth())) {
        if (stale()) return;
        clearAuth();
        setLabel('Spotify', 'Spotify session expired — click to reconnect', false, 'disconnected');
        setTrackUrl('');
        return;
      }
      auth = readAuth();
      if (!auth) return;
    }

    let res;
    try {
      res = await fetch('https://api.spotify.com/v1/me/player/currently-playing', {
        headers: { Authorization: 'Bearer ' + auth.access }
      });
    } catch (e) {
      if (stale()) return;
      overrideState('retry', 'Could not reach Spotify — click to retry');
      return;
    }
    if (stale()) return;           // a newer fetch / SDK tick owns the label now

    if (res.status === 401) {
      if (retry && (await refreshAuth())) return fetchPlaying(false);
      if (stale()) return;
      clearAuth();
      setLabel('Spotify', 'Spotify session expired — click to reconnect', false, 'disconnected');
      setTrackUrl('');
      return;
    }
    if (res.status === 429) {
      // Rate limit (our play/pause burst fetches in quick succession):
      // keep the current view — wiping it here is what made the label,
      // controls and Favorite vanish and come back.
      setTimeout(() => fetchPlaying(true), 3000);
      return;
    }
    if (res.status === 204 || res.status === 404) {
      // Transfer/SDK-reconnect lag answers empty in bursts around
      // play/pause — grace period before wiping (keeps Favorite visible).
      if (stale() || !emptyConfirmed()) return;
      isPlaying = false;
      setLabel('Nothing playing', 'No playback on Spotify', true, 'nothing');
      setTrackUrl('');
      return;
    }
    if (res.status === 403) {
      await handleForbidden(res, auth);
      return;
    }
    if (!res.ok) {
      // Transient server answer — retry shortly, but keep the track:
      // clearing it here hides Favorite and resets its state.
      if (stale()) return;
      overrideState('retry', 'Spotify error ' + res.status + ' — click to retry');
      setTimeout(() => fetchPlaying(true), 5000);
      return;
    }

    const j = await res.json();
    if (stale()) return;           // discarded — do not touch the label
    const item = j && j.item;
    if (!item) {
      if (stale() || !emptyConfirmed()) return;   // same grace as the 204 path
      isPlaying = false;
      setLabel('Nothing playing', 'No playback on Spotify', true, 'nothing');
      setTrackUrl('');
      return;
    }
    const artists = (item.artists || []).map(a => a.name).join(', ');
    let label = item.name + (artists ? ' — ' + artists : '');
    // Server state lags right after a play/pause click — drop the
    // stale answer so the label and icon don't flip back and forth.
    if (pendingState) {
      if (Date.now() >= pendingState.until) pendingState = null;
      else if (!!j.is_playing !== pendingState.playing) return;
      else pendingState = null;                      // server caught up
    }
    // Server still reports the track we just skipped away from.
    if (isStaleNextAnswer(item.uri || '')) return;
    if (stale()) return;
    isPlaying = !!j.is_playing;
    if (!deviceSelected) {
      deviceSelected = true;
      updateControls();
      recheckFavAfterDevice();   // login path: device just became known
    }
    setLabel(label,
      j.is_playing ? 'Now playing on Spotify' : 'Paused on Spotify',
      true, 'playing');
    setTrackUrl(item.external_urls && item.external_urls.spotify ? item.external_urls.spotify : '',
      item.uri || '');
    // Track changed → ask Spotify whether ⏭ still has a next.
    fetchQueueState();
  }

  function stopPoll() {
    if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
  }

  function startPoll() {
    if (!pollTimer) pollTimer = setInterval(() => { fetchPlaying(true); fetchQueueState(); }, POLL_MS);
  }

  // ---- Playback commands (Player API) --------------------------------
  function setNextBlocked(b) {
    b = !!b;
    nextBlocked = b;
    saveNextGate();
    updateControls();
    // Next just became clickable → open Play + Music one beat later
    // (same order as boot: Next first, then the rest together).
    if (!nextBlocked && nextReady && !playReady) {
      setTimeout(() => {
        if (nextBlocked || !nextReady || playReady) return;
        const next = document.getElementById('spotify-next');
        if (next && next.disabled) return;   // Next never unlocked — wait
        playReady = true;
        updateControls();
      }, 150);
    }
  }

  // GET /me/player/queue — ground truth for the ⏭ gate.
  // Returns true when Spotify answered with a body.
  async function fetchQueueState() {
    const now = Date.now();
    if (now - queueAt < 4000) return false;
    queueAt = now;
    const r = await apiGet('me/player/queue');
    if (!r.j) return false;   // an unknown answer never moves the button
    const has = !!(r.j.queue && r.j.queue.length);
    setNextBlocked(!has);
    return true;
  }

  const COMMANDS = {
    next:  { path: 'me/player/next', method: 'POST' },
    play:  { path: 'me/player/play', method: 'PUT' },
    pause: { path: 'me/player/pause', method: 'PUT' }
  };

  // Volume: poke the SDK player (this browser) for an instant response
  // AND the Web API for whichever device is actually active — phone or
  // desktop included. Fire-and-forget: a stale token just misses one
  // tick and the next poll refreshes it.
  function applyVolume(percent) {
    const v = Math.max(0, Math.min(100, Math.round(percent)));
    if (webPlayer) { try { webPlayer.setVolume(v / 100); } catch (e) {} }
    const auth = readAuth();
    if (!auth || !auth.access) return;
    fetch('https://api.spotify.com/v1/me/player/volume?volume_percent=' + v, {
      method: 'PUT',
      headers: { Authorization: 'Bearer ' + auth.access }
    }).catch(function () {});
  }

  async function playerCommand(kind, retried) {
    // ⏭ on a dead-end queue has nothing to skip to — the button is
    // dimmed while blocked and this guard backs the visual state up.
    if (kind === 'next' && nextBlocked) return;
    let auth = readAuth();
    if (!auth || !auth.access) return;
    if (auth.expiresAt && Date.now() >= auth.expiresAt) {
      if (!(await refreshAuth())) {
        clearAuth();
        setLabel('Spotify', 'Spotify session expired — click to reconnect', false, 'disconnected');
        setTrackUrl('');
        return;
      }
      auth = readAuth();
      if (!auth) return;
    }
    const spec = COMMANDS[kind];
    if (!spec) return;
    lastCommand = kind;
    // ⏭ changes the track — Favorite must show Loading at once, not
    // the previous track's Saved/Favorite until Spotify catches up.
    if (kind === 'next') lockFavForTrackChange();

    let res;
    try {
      res = await fetch('https://api.spotify.com/v1/' + spec.path, {
        method: spec.method,
        headers: { Authorization: 'Bearer ' + auth.access }
      });
    } catch (e) {
      overrideState('retry', 'Could not reach Spotify — click to retry');
      return;
    }

    if (res.status === 401 && !retried) {
      if (await refreshAuth()) return playerCommand(kind, true);
      clearAuth();
      setLabel('Spotify', 'Spotify session expired — click to reconnect', false, 'disconnected');
      setTrackUrl('');
      return;
    }
    if (res.status === 404) {
      // No active Spotify device anywhere — the overlay explains it.
      overrideState('nodevice', 'No Spotify device — click for help');
      renderHelp('nodevice');
      return;
    }
    if (res.status === 403) {
      const msg = await errorBodyMessage(res);
      lastError = msg;
      if (/scope/i.test(msg)) {
        overrideState('reconnect', 'Permission missing — click for help');
        renderHelp('reconnect');
      } else {
        overrideState('premium', '403: ' + clip(msg, 90) + ' — click for fix instructions');
        renderHelp('premium');
      }
      return;
    }
    if (res.status === 429) return;    // command cooldown — the poll catches up

    if (res.ok) {
      // Optimistic icon flip, then refresh the label; a second fetch
      // shortly after catches Spotify's server-side lag. Play/pause
      // opens a guard window — until it closes (or the server agrees),
      // fetchPlaying ignores answers that contradict the click, which
      // is what made the label flicker.
      if (kind === 'play') isPlaying = true;
      if (kind === 'pause') isPlaying = false;
      if (kind === 'play' || kind === 'pause') {
        pendingState = { playing: isPlaying, until: Date.now() + 3000 };
      }
      if (kind === 'next') {
        pendingNext = { prevUri: favUriCache, until: Date.now() + 3000 };
      }
      updateControls();
      fetchPlaying(true);
      setTimeout(() => fetchPlaying(true), 1500);
      if (kind === 'play' || kind === 'pause') {
        setTimeout(() => fetchPlaying(true), 3000);   // clears any lag
      }
    }
  }

  // ---- Help overlay --------------------------------------------------
  // Shown instead of navigating anywhere whenever the status is in an
  // error state. Each view carries its own step-by-step fix.
  function renderHelp(kind) {
    const views = {
      premium: {
        title: 'Spotify Premium required',
        lines: [
          'Spotify blocks every Web API call of a Development Mode app while the account that OWNS the app has no active Premium. Every other 403 is reported in this same state.',
          'Already subscribed but still here? Check in order:',
          '1. Open spotify.com/account with the EXACT account that owns the app at developer.spotify.com/dashboard — it must say Premium there. A subscription bought on a different account does not count.',
          '2. Paid just now? Spotify says activation can take a few hours — press Retry later.',
          '3. Read the exact answer below (Spotify said: ...) — it names the real cause: wrong account, revoked token, or a restriction.',
          '4. Wrong account signed in? open.spotify.com/account/apps → this app → Revoke, click the status label to reconnect with the Premium account, then Retry.'
        ],
        action: 'Retry',
        run: () => fetchPlaying(true)
      },
      reconnect: {
        title: 'Spotify permissions changed',
        lines: [
          'This sign-in does not carry a permission the feature needs — the app requested new scopes after you connected (the in-browser player needs user-read-email and user-read-private; Favorite/Music need the library scopes).',
          'Press Reconnect and approve the updated permission list.'
        ],
        action: 'Reconnect',
        run: () => startConnect()
      },
      failed: {
        title: 'Sign-in failed',
        lines: [
          'Spotify rejected the token exchange. Check:',
          '• Client ID matches the app at developer.spotify.com/dashboard',
          '• Redirect URIs must contain ' + redirectUri(),
          '• The app owner account has Premium (required for Development Mode apps)',
          'Press Open settings to review both fields.'
        ],
        action: 'Open settings',
        run: () => startConnect()
      },
      nodevice: {
        title: 'No Spotify device',
        lines: [
          'Playback commands need an active Spotify device — nothing is playing anywhere right now.',
          'Open the Spotify app on any device (desktop, web player, or phone) and start playing, then press Try again.'
        ],
        action: 'Try again',
        run: () => { if (lastCommand) playerCommand(lastCommand); else fetchPlaying(true); }
      }
    };
    const v = views[kind];
    if (!v) return;

    const detail = lastError && kind === 'premium'
      ? '<div style="margin-bottom:10px;color:var(--error);font-size:11px;line-height:1.5;">Spotify said: "' + esc(clip(lastError, 160)) + '"</div>'
      : '';
    const body = v.lines.map(l =>
      '<div style="margin-bottom:8px;color:var(--text-secondary);font-size:12px;line-height:1.6;">' + esc(l) + '</div>'
    ).join('');

    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay clear';
    overlay.innerHTML =
      '<div class="modal">' +
        '<div class="modal-header"><span class="modal-title">' + esc(v.title) + '</span><button class="modal-close">&times;</button></div>' +
        '<div class="modal-body">' + detail + body + '</div>' +
        '<div class="modal-footer" style="display:flex;gap:8px;">' +
          '<button class="modal-btn primary" id="spotify-help-action" style="flex:1;">' + esc(v.action) + '</button>' +
          '<button class="modal-btn" id="spotify-help-close" style="flex:1;">Close</button>' +
        '</div>' +
      '</div>';
    document.body.appendChild(overlay);

    const onKey = (e) => { if (e.key === 'Escape') close(); };
    function close() {
      document.removeEventListener('keydown', onKey);
      overlay.remove();
    }
    overlay.querySelector('.modal-close').addEventListener('click', close);
    overlay.querySelector('#spotify-help-close').addEventListener('click', close);
    overlay.querySelector('#spotify-help-action').addEventListener('click', () => {
      close();
      v.run();
    });
    document.addEventListener('keydown', onKey);
  }

  // ---- Web Playback SDK (in-browser player) --------------------------
  // Served from our own public/ (public/spotify-player.js → iframe
  // public/spotify-embedded/) instead of sdk.scdn.co: the embedded
  // index.html carries the robustness fix, so the console stays clean.
  // To revert to Spotify's CDN untouched: set script.src below back to
  // 'https://sdk.scdn.co/spotify-player.js'.
  // Once the player connects, this browser becomes a real Spotify
  // Connect device named "TMG", so playback can be moved here
  // from the device picker below.
  let sdkReadyPromise = null;
  let webPlayerPromise = null;
  let webPlayer = null;
  let webDeviceId = '';
  let webNotice = '';      // deferred SDK error, shown in the device dialog once
  // Spotify Connect lists this SDK device under this name — also in
  // other tabs or a stale session, where the device_id differs from
  // ours. The picker filters by name so "TMG" never shows twice.
  const WEB_DEVICE_NAME = 'TMG';

  function ensureSdkLoaded() {
    if (window.Spotify && window.Spotify.Player) return Promise.resolve();
    if (sdkReadyPromise) return sdkReadyPromise;
    sdkReadyPromise = new Promise((resolve, reject) => {
      const prev = window.onSpotifyWebPlaybackSDKReady;
      window.onSpotifyWebPlaybackSDKReady = function () {
        if (typeof prev === 'function') { try { prev(); } catch (e) {} }
        resolve();
      };
      const script = document.createElement('script');
      script.src = 'spotify-player.js';
      script.async = true;
      script.onerror = function () {
        sdkReadyPromise = null;
        reject(new Error('Could not load the Spotify player script.'));
      };
      document.head.appendChild(script);
      setTimeout(() => {
        if (!(window.Spotify && window.Spotify.Player)) {
          sdkReadyPromise = null;
          reject(new Error('Timed out loading the Spotify player script.'));
        }
      }, 20000);
    });
    return sdkReadyPromise;
  }

  function disconnectWebPlayer() {
    if (webPlayer) {
      try { webPlayer.disconnect(); } catch (e) {}
    }
    webPlayer = null;
    webDeviceId = '';
    webPlayerPromise = null;
  }

  // Resolves to this browser's device_id, starting the SDK player on
  // first use. Rejects with a user-facing message on failure.
  function ensureWebPlayer() {
    if (webPlayer && webDeviceId) return Promise.resolve(webDeviceId);
    if (webPlayerPromise) return webPlayerPromise;
    webPlayerPromise = new Promise((resolve, reject) => {
      ensureSdkLoaded().then(() => {
        const auth0 = readAuth();
        if (!auth0 || !auth0.access) {
          reject(new Error('Not connected.'));
          return;
        }
        const player = new window.Spotify.Player({
          name: WEB_DEVICE_NAME,
          getOAuthToken: (cb) => {
            const a = readAuth();
            if (a && a.access && (!a.expiresAt || Date.now() < a.expiresAt - 30000)) {
              cb(a.access);
              return;
            }
            refreshAuth().then((ok) => {
              const b = readAuth();
              cb(ok && b && b.access ? b.access : '');
            });
          },
          volume: readVolume() / 100
        });
        let settled = false;
        const timer = setTimeout(() => {
          if (settled) return;
          settled = true;
          try { player.disconnect(); } catch (e) {}
          webPlayerPromise = null;
          reject(new Error('The web player did not start in time.'));
        }, 20000);
        const fail = (msg) => {
          if (settled) { webNotice = msg; return; }   // post-ready: remember only
          settled = true;
          clearTimeout(timer);
          try { player.disconnect(); } catch (e) {}
          webPlayerPromise = null;
          reject(new Error(msg));
        };
        player.on('ready', (data) => {
          webPlayer = player;
          webDeviceId = data.device_id;
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            resolve(webDeviceId);
          }
        });
        player.on('authentication_error', () => fail('Spotify session expired — reconnect.'));
        player.on('account_error', () => fail('Premium is required for web playback.'));
        player.on('initialization_error', () => fail('Could not start the Spotify web player.'));
        player.on('player_state_changed', updateFromSdkState);
        Promise.resolve(player.connect()).then((ok) => {
          if (ok === false) fail('Could not start the Spotify web player.');
        }).catch(() => fail('Could not start the Spotify web player.'));
      }).catch((e) => {
        webPlayerPromise = null;
        reject(e);
      });
    });
    return webPlayerPromise;
  }

  // Realtime label updates while the in-browser player is active —
  // the 15s poll keeps covering everything else. Bumps nowGen so any
  // HTTP currently-playing reply already in flight cannot land after
  // this and flicker the name back to the previous track.
  function updateFromSdkState(state) {
    if (!state) return;
    nowGen++;
    const track = state.track_window && state.track_window.current_track;
    if (!track) {
      if (!emptyConfirmed()) return;            // grace before wipe
      isPlaying = false;
      setLabel('Nothing playing', 'No playback on Spotify', true, 'nothing');
      setTrackUrl('');
      return;
    }
    const artists = (track.artists || []).map(a => a.name).join(', ');
    let label = track.name + (artists ? ' — ' + artists : '');
    isPlaying = !state.paused;
    if (!deviceSelected) {
      deviceSelected = true;
      updateControls();
      recheckFavAfterDevice();
    }
    setLabel(label,
      state.paused ? 'Paused on Spotify' : 'Now playing on Spotify',
      true, 'playing');
    setTrackUrl(track.external_urls && track.external_urls.spotify ? track.external_urls.spotify : '',
      track.uri || '');
    fetchQueueState();
  }

  // GET /me/player/devices — { devices } or { problem } where problem
  // is 'expired' | 'scope' | 'premium' | 'forbidden' | 'network'.
  async function fetchDevices(tried) {
    let auth = readAuth();
    if (!auth || !auth.access) return { problem: 'expired' };
    if (auth.expiresAt && Date.now() >= auth.expiresAt) {
      if (!(await refreshAuth())) return { problem: 'expired' };
      auth = readAuth();
      if (!auth) return { problem: 'expired' };
    }
    let res;
    try {
      res = await fetch('https://api.spotify.com/v1/me/player/devices', {
        headers: { Authorization: 'Bearer ' + auth.access }
      });
    } catch (e) {
      return { problem: 'network' };
    }
    if (res.status === 401 && !tried) {
      if (await refreshAuth()) return fetchDevices(true);
      return { problem: 'expired' };
    }
    if (res.status === 403) {
      const msg = await errorBodyMessage(res);
      lastError = msg;
      if (/scope/i.test(msg)) return { problem: 'scope' };
      if (/premium/i.test(msg)) return { problem: 'premium' };
      return { problem: 'forbidden' };
    }
    if (!res.ok) return { problem: 'network' };
    const j = await res.json();
    return { devices: (j && j.devices) || [] };
  }

  // PUT /me/player — move playback to another Connect device.
  async function transferPlayback(deviceId, tried) {
    let auth = readAuth();
    if (!auth || !auth.access) return { problem: 'expired' };
    if (auth.expiresAt && Date.now() >= auth.expiresAt) {
      if (!(await refreshAuth())) return { problem: 'expired' };
      auth = readAuth();
      if (!auth) return { problem: 'expired' };
    }
    let res;
    try {
      res = await fetch('https://api.spotify.com/v1/me/player', {
        method: 'PUT',
        headers: {
          Authorization: 'Bearer ' + auth.access,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ device_ids: [deviceId] })
      });
    } catch (e) {
      return { problem: 'network' };
    }
    if (res.status === 401 && !tried) {
      if (await refreshAuth()) return transferPlayback(deviceId, true);
      clearAuth();
      setLabel('Spotify', 'Spotify session expired — click to reconnect', false, 'disconnected');
      setTrackUrl('');
      return { problem: 'expired' };
    }
    if (res.status === 403) {
      const msg = await errorBodyMessage(res);
      lastError = msg;
      if (/scope/i.test(msg)) return { problem: 'scope' };
      if (/premium/i.test(msg)) return { problem: 'premium' };
      return { problem: 'forbidden' };
    }
    if (res.status === 404) return { problem: 'gone' };
    if (res.status === 429) return { problem: 'busy' };
    if (!res.ok) return { problem: 'network' };
    return { ok: true };
  }

  // ---- Device picker dialog ------------------------------------------
  let deviceOverlay = null;
  let deviceClose = null;

  function openDeviceDialog() {
    if (deviceOverlay) return;
    if (!readAuth()) { startConnect(); return; }
    deviceOverlay = document.createElement('div');
    deviceOverlay.className = 'modal-overlay clear';
    deviceOverlay.innerHTML =
      '<div class="modal spotify-dlg">' +
        '<div class="modal-header"><span class="modal-title">Playback device</span><button class="modal-close">&times;</button></div>' +
        '<div class="modal-body">' +
          '<div id="sp-device-msg" style="display:none;color:var(--text-secondary);font-size:12px;line-height:1.6;margin-top:8px;"></div>' +
          '<div id="sp-device-list"></div>' +
        '</div>' +
        '<div class="modal-footer" style="display:flex;gap:8px;">' +
          '<button class="modal-btn" id="sp-device-refresh" style="flex:1;">Refresh</button>' +
          '<button class="modal-btn" id="sp-device-close" style="flex:1;">Close</button>' +
        '</div>' +
      '</div>';
    document.body.appendChild(deviceOverlay);

    const onKey = (e) => { if (e.key === 'Escape') close(); };
    function close() {
      document.removeEventListener('keydown', onKey);
      if (deviceOverlay) { deviceOverlay.remove(); deviceOverlay = null; }
      deviceClose = null;
    }
    deviceClose = close;
    deviceOverlay.querySelector('.modal-close').addEventListener('click', close);
    deviceOverlay.querySelector('#sp-device-close').addEventListener('click', close);
    deviceOverlay.querySelector('#sp-device-refresh').addEventListener('click', () => loadDeviceList());
    document.addEventListener('keydown', onKey);
    loadDeviceList();
  }

  function closeDeviceDialog() {
    if (deviceClose) deviceClose();
  }

  // Inline message under the list; optional action button.
  function deviceMsg(html, actionLabel, actionFn) {
    const msg = document.getElementById('sp-device-msg');
    if (!msg) return;
    if (!html) { msg.style.display = 'none'; msg.innerHTML = ''; return; }
    msg.style.display = 'block';
    msg.innerHTML = html;
    if (actionLabel) {
      const b = document.createElement('button');
      b.className = 'modal-btn';
      b.style.cssText = 'display:block;margin-top:8px;';
      b.textContent = actionLabel;
      b.addEventListener('click', actionFn);
      msg.appendChild(b);
    }
  }

  function showDeviceProblem(problem) {
    if (problem === 'expired') {
      deviceMsg('Your Spotify session has expired.', 'Reconnect', () => {
        closeDeviceDialog();
        requireReconnect();
        startConnect();
      });
    } else if (problem === 'scope') {
      deviceMsg('TMG needs a new Spotify permission for this.', 'Reconnect', () => {
        closeDeviceDialog();
        requireReconnect();
        startConnect();
      });
    } else if (problem === 'premium' || problem === 'forbidden') {
      deviceMsg('Spotify Premium is required for this app right now.', 'How to fix', () => {
        closeDeviceDialog();
        renderHelp('premium');
      });
    } else if (problem === 'gone') {
      deviceMsg('That device is no longer available.', 'Refresh', () => loadDeviceList());
    } else if (problem === 'busy') {
      deviceMsg('Spotify asked us to slow down — wait a few seconds.', 'Refresh', () => loadDeviceList());
    } else {
      deviceMsg('Could not reach Spotify.', 'Retry', () => loadDeviceList());
    }
  }

  async function loadDeviceList() {
    const list = document.getElementById('sp-device-list');
    if (!list) return;
    deviceMsg('');
    list.innerHTML = '<div class="sp-device-loading">Loading devices…</div>';
    if (webNotice) { deviceMsg(esc(webNotice)); webNotice = ''; }

    const result = await fetchDevices();
    if (!document.getElementById('sp-device-list')) return;   // dialog closed meanwhile
    if (result.problem) {
      list.innerHTML = '';
      showDeviceProblem(result.problem);
      return;
    }
    const devices = result.devices;

    // Pinned row: this browser via the Web Playback SDK.
    const browserActive = !!(webDeviceId &&
      devices.some(d => (d.id === webDeviceId || d.name === WEB_DEVICE_NAME) && d.is_active));
    const rows = [
      '<div class="sp-device browser' + (browserActive ? ' active selected' : '') + '">' +
        '<div><div class="sp-device-name">This browser (TMG)</div>' +
        '<div class="sp-device-meta">' + (browserActive ? 'Selected' : 'Ready') + '</div></div>' +
      '</div>'
    ];
    if (!devices.length) {
      rows.push('<div class="sp-device-loading">No other devices found. Open the Spotify app on a phone or computer so it appears here.</div>');
    }
    let activeTip = '';
    devices.forEach((d) => {
      if (!d || !d.id) return;
      // Any device under our SDK name is this browser (pinned row
      // covers it) — including a stale session with another device_id.
      if (d.id === webDeviceId || d.name === WEB_DEVICE_NAME) {
        if (d.is_active) activeTip = 'this browser';
        return;
      }
      // Meta is state only: Ready (default) or Selected (active).
      const meta = d.is_active ? 'Selected' : 'Ready';
      rows.push(
        '<div class="sp-device' + (d.is_active ? ' active selected' : '') + '" data-id="' + esc(d.id) + '">' +
          '<div><div class="sp-device-name">' + esc(d.name || 'Unnamed device') + '</div>' +
          '<div class="sp-device-meta">' + esc(meta) + '</div></div>' +
        '</div>'
      );
      if (d.is_active && !activeTip) activeTip = d.name || 'unknown device';
    });
    list.innerHTML = rows.join('');

    const browserRow = list.querySelector('.sp-device.browser');
    if (browserRow) {
      browserRow.addEventListener('click', () => playInBrowser());
      // Not active yet — still the default pick when nothing else is.
      if (!browserActive && !devices.some(d => d && d.is_active)) {
        browserRow.classList.add('selected');
      }
    }
    list.querySelectorAll('.sp-device[data-id]').forEach((row) => {
      row.addEventListener('click', () => {
        list.querySelectorAll('.sp-device').forEach(x => x.classList.remove('selected'));
        row.classList.add('selected');
        const m = row.querySelector('.sp-device-meta');
        if (m) m.textContent = 'Selected';
        doTransfer(row.getAttribute('data-id'));
      });
    });

    // Status-bar tooltip: show the current target device.
    const deviceBtn = document.getElementById('spotify-device');
    if (deviceBtn) {
      deviceBtn.setAttribute('data-tip',
        activeTip ? ('Device: ' + activeTip + ' — click to change') : 'Playback device — click to choose');
    }
  }

  async function doTransfer(deviceId) {
    deviceMsg('');
    const r = await transferPlayback(deviceId, false);
    if (r.ok) {
      deviceSelected = true;
      updateControls();
      fetchPlaying(true);
      recheckFavAfterDevice();
      setTimeout(() => { if (document.getElementById('sp-device-list')) loadDeviceList(); }, 800);
    } else {
      showDeviceProblem(r.problem);
    }
  }

  async function playInBrowser() {
    deviceMsg('');
    let id;
    try {
      id = await ensureWebPlayer();
    } catch (e) {
      deviceMsg(esc((e && e.message) || 'Could not start the web player.'),
        'Retry', () => playInBrowser());
      return;
    }
    const r = await transferPlayback(id, false);
    if (r.ok) {
      deviceSelected = true;
      updateControls();
      fetchPlaying(true);
      recheckFavAfterDevice();
      setTimeout(() => { if (document.getElementById('sp-device-list')) loadDeviceList(); }, 800);
    } else {
      showDeviceProblem(r.problem);
    }
  }

  // ---- Favorite (Your Library) + Music dialog -------------------------
  function updateFavBtn() {
    const b = document.getElementById('spotify-fav');
    if (!b) return;
    // Loading until the first boot fetch has settled AND the current
    // track's Saved-check finishes. No track after a completed check →
    // still inert (nothing to toggle).
    const loading = !bootReady || !favReady;
    const inert = loading || !favUriCache;
    b.disabled = inert;
    b.classList.toggle('disabled', inert);
    b.setAttribute('aria-disabled', inert ? 'true' : 'false');
    b.classList.toggle('saved', !loading && !!favUriCache && favSaved);
    if (loading) {
      b.textContent = 'Loading';
      b.setAttribute('data-tip', 'Loading');
    } else if (!favUriCache) {
      b.textContent = 'Favorite';
      b.setAttribute('data-tip', 'Nothing to save yet — play a track first');
    } else if (favSaved) {
      b.textContent = 'Saved';
      b.setAttribute('data-tip', 'In Your Library — click to remove');
    } else {
      b.textContent = 'Favorite';
      b.setAttribute('data-tip', 'Save this track to Your Library');
    }
  }

  function flashFavTip(text) {
    const b = document.getElementById('spotify-fav');
    if (!b) return;
    b.setAttribute('data-tip', text);
    clearTimeout(flashFavTimer);
    flashFavTimer = setTimeout(() => { flashFavTimer = 0; updateFavBtn(); }, 3000);
  }

  // GET with token refresh + the standard403 mapping → { j } | { problem }
  async function apiGet(path, tried) {
    let auth = readAuth();
    if (!auth || !auth.access) return { problem: 'expired' };
    if (auth.expiresAt && Date.now() >= auth.expiresAt) {
      if (!(await refreshAuth())) return { problem: 'expired' };
      auth = readAuth();
      if (!auth) return { problem: 'expired' };
    }
    let res;
    try {
      res = await fetch('https://api.spotify.com/v1/' + path, {
        headers: { Authorization: 'Bearer ' + auth.access }
      });
    } catch (e) {
      return { problem: 'network' };
    }
    if (res.status === 401 && !tried) {
      if (await refreshAuth()) return apiGet(path, true);
      return { problem: 'expired' };
    }
    if (res.status === 403) {
      const msg = await errorBodyMessage(res);
      lastError = msg;
      if (/scope/i.test(msg)) return { problem: 'scope' };
      return { problem: 'forbidden' };
    }
    if (res.status === 404) return { problem: 'gone' };
    if (res.status === 429) return { problem: 'rate' };
    if (!res.ok) return { problem: 'network' };
    try { return { j: await res.json() }; } catch (e) { return { problem: 'network' }; }
  }

  // POST / PUT with token refresh + the standard403 mapping → { j } | { problem }
  async function apiSend(method, path, body, tried) {
    let auth = readAuth();
    if (!auth || !auth.access) return { problem: 'expired' };
    if (auth.expiresAt && Date.now() >= auth.expiresAt) {
      if (!(await refreshAuth())) return { problem: 'expired' };
      auth = readAuth();
      if (!auth) return { problem: 'expired' };
    }
    let res;
    try {
      res = await fetch('https://api.spotify.com/v1/' + path, {
        method,
        headers: {
          Authorization: 'Bearer ' + auth.access,
          'Content-Type': 'application/json'
        },
        body: body !== undefined ? JSON.stringify(body) : undefined
      });
    } catch (e) {
      return { problem: 'network' };
    }
    if (res.status === 401 && !tried) {
      if (await refreshAuth()) return apiSend(method, path, body, true);
      return { problem: 'expired' };
    }
    if (res.status === 403) {
      const msg = await errorBodyMessage(res);
      lastError = msg;
      if (/scope/i.test(msg)) return { problem: 'scope' };
      return { problem: 'forbidden' };
    }
    if (res.status === 404) return { problem: 'gone' };
    if (res.status === 429) return { problem: 'rate' };
    if (!res.ok) return { problem: 'network' };
    if (res.status === 204) return { j: null };
    try { return { j: await res.json() }; } catch (e) { return { j: null }; }
  }

  // GET /me/library/contains?uris=… — is the current track saved?
  // Unlocks ONLY on a real array reply for the current uri+version.
  // Network / scope / stale answers leave the button disabled + Loading.
  async function checkFavState(uri, version) {
    const r = await apiGet('me/library/contains?uris=' + encodeURIComponent(uri));
    // Drop the reply unless it is still the newest thing that matters:
    // a slow `contains` must never overwrite a click or a newer track.
    if (uri !== favUriCache || version !== favVersion) return;
    if (!r.j || !Array.isArray(r.j)) return;    // no data → stay locked
    favSaved = !!r.j[0];
    favReady = true;
    updateFavBtn();
    updateControls();
  }

  // After login + a playback device is ready, force a fresh
  // `contains` for the on-screen track (cache alone can be stale
  // from another session/device).
  function recheckFavAfterDevice() {
    if (!readAuth() || !favUriCache) return;
    const v = ++favVersion;
    checkFavState(favUriCache, v);
  }

  // PUT / DELETE /me/library?uris=… — toggle the current track. The
  // label flips immediately (intent) and a failed reply flips it
  // back; favVersion makes each click the sole owner of the state, so
  // rapid clicks and stale `contains` replies never fight over the
  // button text.
  async function toggleFavorite(tried, next) {
    const uri = favUriCache;
    if (!uri || !favReady) return;
    if (next === undefined) next = !favSaved;
    let auth = readAuth();
    if (!auth || !auth.access) { startConnect(); return; }
    if (auth.expiresAt && Date.now() >= auth.expiresAt) {
      if (!(await refreshAuth())) { requireReconnect(); return; }
      auth = readAuth();
      if (!auth) return;
    }
    const v = ++favVersion;
    const revert = () => {
      if (favVersion !== v) return;     // a newer click owns the state
      favSaved = !next;
      updateFavBtn();
    };
    favSaved = next;                    // optimistic — no round-trip lag
    updateFavBtn();
    let res;
    try {
      res = await fetch('https://api.spotify.com/v1/me/library?uris=' + encodeURIComponent(uri), {
        method: next ? 'PUT' : 'DELETE',
        headers: { Authorization: 'Bearer ' + auth.access }
      });
    } catch (e) {
      revert();
      flashFavTip('Could not reach Spotify — try again');
      return;
    }
    if (res.status === 401 && !tried) {
      if (await refreshAuth()) return toggleFavorite(true, next);
      revert();
      requireReconnect();
      return;
    }
    if (res.status === 403) {
      const msg = await errorBodyMessage(res);
      lastError = msg;
      revert();
      if (/scope/i.test(msg)) { requireReconnect(); return; }
      renderHelp('premium');      // every other403 → Premium overlay
      return;
    }
    if (!res.ok) {
      revert();
      flashFavTip('Spotify error ' + res.status + ' — try again');
    }
  }

  // ---- Music dialog: search + favorites + playlists -------------------
  let musicOverlay = null;
  let musicClose = null;
  let musicSearchTimer = null;
  let musicFavUris = [];     // saved-library URIs in display order —
                              // Favorites plays through itself from the
                              // clicked song to the end

  function musicMsg(html, actionLabel, actionFn) {
    const msg = document.getElementById('music-msg');
    if (!msg) return;
    if (!html) { msg.style.display = 'none'; msg.innerHTML = ''; return; }
    msg.style.display = 'block';
    msg.innerHTML = html;
    if (actionLabel) {
      const b = document.createElement('button');
      b.className = 'modal-btn';
      b.style.cssText = 'display:block;margin-top:8px;';
      b.textContent = actionLabel;
      b.addEventListener('click', actionFn);
      msg.appendChild(b);
    }
  }

  function musicProblem(problem) {
    if (problem === 'expired') {
      musicMsg('Your Spotify session has expired.', 'Reconnect', () => {
        closeMusicDialog();
        requireReconnect();
        startConnect();
      });
    } else if (problem === 'scope') {
      musicMsg('TMG needs a new Spotify permission for this.', 'Reconnect', () => {
        closeMusicDialog();
        requireReconnect();
        startConnect();
      });
    } else if (problem === 'forbidden') {
      musicMsg('Spotify Premium is required for this app right now.', 'How to fix', () => {
        closeMusicDialog();
        renderHelp('premium');
      });
    } else {
      musicMsg('Could not reach Spotify.', 'Retry', () => loadMusicLists());
    }
  }

  // Smallest cover in the image list (Spotify returns largest first).
  function musicCover(images) {
    const pick = images && images.length ? images[images.length - 1] : null;
    if (pick && pick.url) {
      return '<img class="sp-music-cover" src="' + esc(pick.url) + '" alt="" loading="lazy">';
    }
    // Placeholder keeps the text on the same x as covered rows.
    return '<span class="sp-music-cover sp-music-cover-empty"></span>';
  }

  // Rows in the Music dialog: centered like a playlist title (cover +
  // centered text block, no left/right split).
  function musicTrackRow(t) {
    if (!t || !t.uri) return '';
    const artists = (t.artists || []).map(a => a.name).join(', ');
    const albumUri = t.album && t.album.uri ? t.album.uri : '';
    return '<div class="sp-device music-row" data-uri="' + esc(t.uri) + '"' +
      (albumUri ? ' data-album="' + esc(albumUri) + '"' : '') + '>' +
      musicCover(t.album && t.album.images) +
      '<div><div class="sp-device-name">' + esc(t.name) + '</div>' +
      (artists ? '<div class="sp-device-meta">' + esc(artists) + '</div>' : '') +
      '</div></div>';
  }

  function musicPlaylistRow(p) {
    if (!p || !p.uri) return '';
    const owner = p.owner && p.owner.display_name ? p.owner.display_name : '';
    const meta = [owner, 'Playlist'].filter(Boolean).join(' · ');
    return '<div class="sp-device music-row" data-uri="' + esc(p.uri) + '">' +
      musicCover(p.images) +
      '<div><div class="sp-device-name">' + esc(p.name) + '</div>' +
      (meta ? '<div class="sp-device-meta">' + esc(meta) + '</div>' : '') +
      '</div></div>';
  }

  // Favorites: from the clicked track through the end, in display order.
  // Build into a temp playlist so context_uri can play it (raw uris[]
  // does not Autoplay — context does).
  function buildPlayOrder(uri, pool) {
    const p = (pool || []).filter(u => u);
    const i = p.indexOf(uri);
    const rest = (i >= 0 ? p.slice(i + 1) : p)
      .filter((u, k, arr) => arr.indexOf(u) === k);   // dedupe, order kept
    return [uri].concat(rest).slice(0, 100);   // Spotify caps at 100
  }

  // Temp playlist for Favorites playback — reused across clicks.
  let favPlaylistId = null;
  const FAV_PL_KEY = 'tmg-spotify-fav-pl';

  // Replace playlist tracks. 404 = playlist gone — recreate upstream
  // (do NOT fall back to …/tracks: that answers 403 when missing and
  // just adds a second failed call).
  async function replacePlaylistItems(id, uris) {
    return apiSend('PUT', 'playlists/' + id + '/items', { uris });
  }

  const FAV_PL_NAME = 'TMG';

  // Find an existing playlist by exact name (up to 50 first-page results).
  async function findPlaylistByName(name) {
    const r = await apiGet('me/playlists?limit=50');
    if (r.problem) return { problem: r.problem };
    const items = (r.j && r.j.items) || [];
    const hit = items.find(p => p && p.name === name && p.id);
    return hit ? { id: hit.id } : { id: null };
  }

  // Returns { id } on success or { problem } — the caller maps problem
  // to the right dialog (scope → reconnect, etc.), never a blind
  // "Could not reach Spotify". Stored id is verified first so a deleted
  // playlist never produces a 404 PUT (or an error message).
  // Before creating, search for an existing "TMG" playlist — reuse it.
  async function ensureFavPlaylist(uris) {
    if (!favPlaylistId) {
      try { favPlaylistId = window.TmgJsonState.getItem(FAV_PL_KEY) || null; } catch (e) {}
    }
    if (favPlaylistId) {
      const chk = await apiGet('playlists/' + favPlaylistId + '?fields=id');
      if (chk.j && chk.j.id) {
        const r = await replacePlaylistItems(favPlaylistId, uris);
        if (!r.problem) return { id: favPlaylistId };
        // Vanished between check and PUT — fall through to recreate.
        favPlaylistId = null;
        try { window.TmgJsonState.removeItem(FAV_PL_KEY); } catch (e) {}
        if (r.problem === 'scope' || r.problem === 'expired') return { problem: r.problem };
      } else {
        // gone / unreadable id — forget it and look up by name.
        favPlaylistId = null;
        try { window.TmgJsonState.removeItem(FAV_PL_KEY); } catch (e) {}
        if (chk.problem === 'scope' || chk.problem === 'expired') return { problem: chk.problem };
        if (chk.problem === 'network') return { problem: 'network' };
        // 'gone' → search below (no error UI).
      }
    }
    // Search for an existing "TMG" playlist before creating a new one.
    const found = await findPlaylistByName(FAV_PL_NAME);
    if (found.problem) {
      if (found.problem === 'scope' || found.problem === 'forbidden') return { problem: 'scope' };
      if (found.problem === 'network') return { problem: 'network' };
      // other read failures → fall through to create (best effort)
    } else if (found.id) {
      favPlaylistId = found.id;
      try { window.TmgJsonState.setItem(FAV_PL_KEY, favPlaylistId); } catch (e) {}
      const r = await replacePlaylistItems(favPlaylistId, uris);
      if (!r.problem) return { id: favPlaylistId };
      if (r.problem === 'scope' || r.problem === 'expired' || r.problem === 'forbidden') return { problem: r.problem === 'forbidden' ? 'scope' : r.problem };
      if (r.problem === 'network') return { problem: 'network' };
      // PUT failed for other reasons — drop the id and try create below.
      favPlaylistId = null;
      try { window.TmgJsonState.removeItem(FAV_PL_KEY); } catch (e) {}
    }
    // Create a new private playlist under the current user.
    // Spotify removed POST /users/{id}/playlists — use POST /me/playlists.
    const created = await apiSend('POST', 'me/playlists', {
      name: FAV_PL_NAME,
      public: false,
      collaborative: false,
      description: 'Auto-created by TMG for Music'
    });
    // 403 here is almost always a token issued before playlist-modify-*
    // entered SCOPE (stored scope can look complete after the old
    // refresh fallback) — route to reconnect, never a silent album play.
    if (created.problem === 'scope' || created.problem === 'forbidden') return { problem: 'scope' };
    if (created.problem) return { problem: created.problem };
    if (!created.j || !created.j.id) return { problem: 'network' };
    favPlaylistId = created.j.id;
    try { window.TmgJsonState.setItem(FAV_PL_KEY, favPlaylistId); } catch (e) {}
    const filled = await replacePlaylistItems(favPlaylistId, uris);
    if (filled.problem) {
      // First fill failed — drop the id so next click recreates cleanly.
      favPlaylistId = null;
      try { window.TmgJsonState.removeItem(FAV_PL_KEY); } catch (e) {}
      if (filled.problem === 'scope' || filled.problem === 'forbidden') return { problem: 'scope' };
      return { problem: filled.problem };
    }
    return { id: favPlaylistId };
  }

  async function playFavoritesFrom(uri) {
    const order = buildPlayOrder(uri, musicFavUris);
    const r = await ensureFavPlaylist(order);
    if (r.id) {
      playMusicBody({ context_uri: 'spotify:playlist:' + r.id });
      return;
    }
    // Permissions: show the reconnect path (actionable).
    if (r.problem === 'scope' || r.problem === 'expired') {
      musicProblem(r.problem);
      return;
    }
    // Other playlist failures: stay silent (no album fallback).
  }

  // Search hit → same temp playlist, but only this one track, so
  // context_uri autoplays and Spotify Autoplay continues after it.
  async function playSearchTrack(uri) {
    const r = await ensureFavPlaylist([uri]);
    if (r.id) {
      playMusicBody({ context_uri: 'spotify:playlist:' + r.id });
      return;
    }
    if (r.problem === 'scope' || r.problem === 'expired') {
      musicProblem(r.problem);
      return;
    }
    // Other playlist failures: stay silent (no album fallback).
  }

  function renderMusicList(html, pool) {
    const list = document.getElementById('music-list');
    if (!list) return;
    list.innerHTML = html;
    list.querySelectorAll('.sp-device[data-uri]').forEach((row) => {
      row.addEventListener('click', () => {
        const uri = row.getAttribute('data-uri');
        if (!uri) return;
        // Playlists → context_uri directly.
        if (uri.indexOf('spotify:playlist:') === 0) {
          playMusicBody({ context_uri: uri });
          return;
        }
        // Favorites (array pool) → full order in temp playlist.
        if (pool && pool !== 'search' && pool.length) {
          playFavoritesFrom(uri);
          return;
        }
        // Search results → temp playlist with just this one track.
        if (pool === 'search') {
          playSearchTrack(uri);
          return;
        }
        // No pool — nothing to play; stay quiet (no album fallback).
      });
    });
  }

  // PUT /me/player/play — start a track or playlist context.
  async function playMusicBody(body, tried) {
    // Music-list selection starts a new track — Loading immediately
    // until the on-screen URI's Saved-check returns.
    if (!tried) lockFavForTrackChange();
    let auth = readAuth();
    if (!auth || !auth.access) { closeMusicDialog(); startConnect(); return; }
    if (auth.expiresAt && Date.now() >= auth.expiresAt) {
      if (!(await refreshAuth())) { closeMusicDialog(); requireReconnect(); return; }
      auth = readAuth();
      if (!auth) return;
    }
    // Lists always play in the order shown — turn account shuffle off
    // for this start (best effort). When the list runs out, Spotify's
    // own "more like this" autoplay continues the session.
    try {
      await fetch('https://api.spotify.com/v1/me/player/shuffle?state=false', {
        method: 'PUT',
        headers: { Authorization: 'Bearer ' + auth.access }
      });
    } catch (e) {}
    let res;
    try {
      res = await fetch('https://api.spotify.com/v1/me/player/play', {
        method: 'PUT',
        headers: {
          Authorization: 'Bearer ' + auth.access,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(body)
      });
    } catch (e) {
      musicMsg('Could not reach Spotify.', 'Retry', () => playMusicBody(body));
      return;
    }
    // (music-msg only appears for actionable errors below — no progress line)
    if (res.status === 401 && !tried) {
      if (await refreshAuth()) return playMusicBody(body, true);
      closeMusicDialog();
      requireReconnect();
      return;
    }
    if (res.status === 404) {
      // Device vanished mid-play — no message box; the button gate
      // keeps the Music dialog closed until a device is selected again.
      deviceSelected = false;
      updateControls();
      return;
    }
    if (res.status === 403) {
      const msg = await errorBodyMessage(res);
      lastError = msg;
      if (/scope/i.test(msg)) {
        musicMsg('TMG needs a new Spotify permission for this.', 'Reconnect', () => {
          closeMusicDialog();
          requireReconnect();
          startConnect();
        });
        return;
      }
      closeMusicDialog();
      renderHelp('premium');
      return;
    }
    if (res.status === 429) {
      musicMsg('Spotify asked us to slow down — wait a few seconds.', 'Retry', () => playMusicBody(body));
      return;
    }
    if (!res.ok) {
      musicMsg('Spotify error ' + res.status + '.', 'Retry', () => playMusicBody(body));
      return;
    }
    // context play → ask Spotify what follows ⏭.
    fetchQueueState();
    fetchPlaying(true);
  }

  // GET /me/tracks + /me/playlists — the two default sections.
  async function loadMusicLists() {
    const list = document.getElementById('music-list');
    if (!list) return;
    list.innerHTML = '';
    const [fav, pl] = await Promise.all([
      apiGet('me/tracks?limit=50'),
      apiGet('me/playlists?limit=50')
    ]);
    if (!document.getElementById('music-list')) return;   // closed meanwhile

    let html = '';
    if (fav.j) {
      const tracks = (fav.j.items || []).map(i => i.track).filter(t => t && t.uri);
      musicFavUris = tracks.map(t => t.uri);   // continuation pool
      html += '<div class="music-section">Favorites</div>';
      html += tracks.length
        ? tracks.map(musicTrackRow).join('')
        : '<div class="sp-device-loading">No favorites yet — click Favorite while a track plays.</div>';
    }
    if (pl.j) {
      const playlists = (pl.j.items || []).filter(p => p && p.uri);
      html += '<div class="music-section">Playlists</div>';
      html += playlists.length
        ? playlists.map(musicPlaylistRow).join('')
        : '<div class="sp-device-loading">No playlists found.</div>';
    }
    if (!html) {
      list.innerHTML = '';
      musicProblem(fav.problem || pl.problem || 'network');
      return;
    }
    renderMusicList(html, musicFavUris);
    const problem = fav.j ? pl.problem : null;
    if (problem) musicProblem(problem);
  }

  // GET /search?type=track — Dev Mode caps limit at 10.
  async function loadMusicSearch(q, tried) {
    const list = document.getElementById('music-list');
    if (!list) return;
    list.innerHTML = '';
    const r = await apiGet('search?type=track&limit=10&q=' + encodeURIComponent(q));
    if (!document.getElementById('music-list')) return;
    if (r.problem) {
      list.innerHTML = '';
      musicProblem(r.problem);
      return;
    }
    const tracks = ((r.j && r.j.tracks && r.j.tracks.items) || []).filter(t => t && t.uri);
    renderMusicList(tracks.length
      ? '<div class="music-section">Search results</div>' + tracks.map(musicTrackRow).join('')
      : '<div class="sp-device-loading">No tracks found for "' + esc(q) + '".</div>',
      // 'search' → one-track temp playlist + context_uri (Autoplay).
      'search');
  }

  function openMusicDialog() {
    if (musicOverlay) return;
    if (!readAuth()) { startConnect(); return; }
    musicOverlay = document.createElement('div');
    musicOverlay.className = 'modal-overlay clear';
    musicOverlay.innerHTML =
      '<div class="modal spotify-dlg">' +
        '<div class="modal-header"><span class="modal-title">Music</span><button class="modal-close">&times;</button></div>' +
        '<div class="modal-body">' +
          '<input type="text" id="music-search" class="find-input music-search" autocomplete="off" placeholder="Search tracks…">' +
          '<div id="music-msg" style="display:none;color:var(--text-secondary);font-size:12px;line-height:1.6;margin-top:8px;"></div>' +
          '<div id="music-list"></div>' +
        '</div>' +
        '<div class="modal-footer" style="display:flex;gap:8px;">' +
          '<button class="modal-btn" id="music-refresh" style="flex:1;">Refresh</button>' +
          '<button class="modal-btn" id="music-close" style="flex:1;">Close</button>' +
        '</div>' +
      '</div>';
    document.body.appendChild(musicOverlay);

    const searchInput = musicOverlay.querySelector('#music-search');
    const onKey = (e) => { if (e.key === 'Escape' && !deviceOverlay) close(); };
    function close() {
      document.removeEventListener('keydown', onKey);
      clearTimeout(musicSearchTimer);
      if (musicOverlay) { musicOverlay.remove(); musicOverlay = null; }
      musicClose = null;
    }
    musicClose = close;
    musicOverlay.querySelector('.modal-close').addEventListener('click', close);
    musicOverlay.querySelector('#music-close').addEventListener('click', close);
    musicOverlay.querySelector('#music-refresh').addEventListener('click', () => {
      clearTimeout(musicSearchTimer);
      searchInput.value = '';
      loadMusicLists();
    });
    searchInput.addEventListener('input', () => {
      clearTimeout(musicSearchTimer);
      const q = searchInput.value.trim();
      musicSearchTimer = setTimeout(() => {
        if (q) loadMusicSearch(q);
        else loadMusicLists();
      }, 300);
    });
    document.addEventListener('keydown', onKey);
    loadMusicLists();
  }

  function closeMusicDialog() {
    if (musicClose) musicClose();
  }

  // ---- Sign-in -------------------------------------------------------
  // Drop auth params from the address bar without reloading the app.
  function stripAuthParams() {
    const p = new URLSearchParams(location.search);
    ['code', 'state', 'error', 'error_description', 'spotify'].forEach(k => p.delete(k));
    const qs = p.toString();
    history.replaceState({}, '', location.pathname + (qs ? '?' + qs : ''));
  }

  // Config dialog: shows exactly what to register in the Spotify
  // dashboard and accepts an override (public URLs must be https).
  // Always shown on connect so the URI can be fixed after a failure.
  function askForConfig() {
    return new Promise((resolve) => {
      const overlay = document.createElement('div');
      overlay.className = 'modal-overlay clear';
      overlay.innerHTML =
        '<div class="modal">' +
          '<div class="modal-header"><span class="modal-title">Connect Spotify</span><button class="modal-close">&times;</button></div>' +
          '<div class="modal-body">' +
            '<div style="margin-bottom:12px;color:var(--text-secondary);font-size:12px;line-height:1.6;">' +
              'Go to <span style="color:var(--accent);">developer.spotify.com/dashboard</span> → <b>Create app</b>: ' +
              'paste the URI from the field below into <b>Redirect URIs</b> exactly ' +
              'as shown — character-for-character, same scheme, port and ending (required), ' +
              'tick <b>Web API</b> and <b>Web Playback SDK</b> in "Which API/SDKs are you planning to use?", ' +
              'press <b>Save</b>, then copy the <b>Client ID</b> here. ' +
              'Existing app? Edit it under <b>Settings → Redirect URIs</b> instead. ' +
              'Public URLs are fine but must start with <b>https://</b> — Spotify no longer accepts <b>localhost</b>.' +
            '</div>' +
            '<div style="margin-bottom:4px;color:var(--text-secondary);font-size:12px;">Redirect URI</div>' +
            '<input type="text" id="spotify-redirect-uri" class="find-input" autocomplete="off" style="width:100%;margin-bottom:12px;">' +
            '<div style="margin-bottom:4px;color:var(--text-secondary);font-size:12px;">Client ID</div>' +
            '<input type="text" id="spotify-client-id" class="find-input" autocomplete="off" style="width:100%;" placeholder="Client ID">' +
            '<div id="spotify-config-error" style="display:none;color:var(--error);font-size:11px;margin-top:8px;"></div>' +
          '</div>' +
          '<div class="modal-footer"><button class="modal-btn primary" id="spotify-connect-save">Save</button></div>' +
        '</div>';
      document.body.appendChild(overlay);

      const uriInput = overlay.querySelector('#spotify-redirect-uri');
      const idInput = overlay.querySelector('#spotify-client-id');
      const errBox = overlay.querySelector('#spotify-config-error');
      uriInput.value = redirectUri();
      idInput.value = clientId();

      const showError = (msg) => {
        errBox.textContent = msg;
        errBox.style.display = 'block';
      };
      const done = (v) => { overlay.remove(); resolve(v); };
      const save = () => {
        const id = idInput.value.trim();
        const uri = uriInput.value.trim();
        if (!id) { showError('Client ID is required.'); return; }
        const uriError = validateRedirect(uri);
        if (uriError) { showError(uriError); return; }
        try {
          // Only remember an override — the default is recomputed with
          // the current port on every load.
          if (uri === defaultRedirectUri()) window.TmgJsonState.removeItem(REDIRECT_KEY);
          else window.TmgJsonState.setItem(REDIRECT_KEY, uri);
        } catch (e) {}
        done(id);
      };

      overlay.querySelector('.modal-close').addEventListener('click', () => done(null));
      overlay.querySelector('#spotify-connect-save').addEventListener('click', save);
      [uriInput, idInput].forEach((input) => {
        input.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') save();
          else if (e.key === 'Escape') done(null);
        });
      });
      setTimeout(() => idInput.focus(), 0);
    });
  }

  async function startConnect() {
    // Everything the user sees stays at http://localhost: the dialog
    // opens here, the PKCE verifier is written here, and the tokens
    // land here (the 127.0.0.1 callback is relayed back — see the
    // snippet in index.html). Only a sign-in started while sitting on
    // 127.0.0.1 itself walks home first, then continues.
    if (location.hostname === '127.0.0.1' || location.hostname === '::1' || location.hostname === '[::1]') {
      location.replace('http://localhost:' + location.port + location.pathname + '?spotify=connect');
      return;
    }
    if (!window.crypto || !crypto.subtle) {
      setLabel('Spotify', 'crypto.subtle is unavailable on this origin', false, 'disconnected');
      return;
    }
    const id = await askForConfig();
    if (!id) return;                       // dialog cancelled — never left the page

    try { window.TmgJsonState.setItem(CLIENT_KEY, id); } catch (e) {}
    const verifier = randomString(64);
    try { window.TmgJsonState.setItem(VERIFIER_KEY, verifier); } catch (e) {}
    try { await window.TmgJsonState.flush(); }
    catch (error) { setLabel('Spotify', 'Could not save sign-in settings — click to retry', false, 'failed'); return; }
    const challenge = await sha256b64url(verifier);
    const uri = redirectUri();
    if (loopbackHost()) {
      // localhost hands the sign-in to the registered 127.0.0.1 origin
      // first: client_id, the PKCE challenge, the scope and the exact
      // redirect_uri ride along — THAT page forwards the request to
      // Spotify. Its redirect_uri is byte-identical to the one the
      // token exchange will send after the relay home. The hop is a
      // solid page of its own (/spotify-login.html): the editor must
      // never paint in the sign-in tab, neither here nor on the return.
      const hop = new URLSearchParams({
        spotify: 'go',
        cid: id,
        chal: challenge,
        uri: uri,
        scope: SCOPE
      });
      openSigninTab('http://127.0.0.1' + (location.port ? ':' + location.port : '') +
        '/spotify-login.html?' + hop.toString());
      return;
    }
    const params = new URLSearchParams({
      client_id: id,
      response_type: 'code',
      code_challenge_method: 'S256',
      code_challenge: challenge,
      redirect_uri: uri,
      scope: SCOPE
    });
    openSigninTab('https://accounts.spotify.com/authorize?' + params.toString());
  }

  // The sign-in leaves this page (the 127.0.0.1 hop, then Spotify, then
  // the callback) — it runs in a tab of its own so the editor the user is
  // looking at never goes anywhere. A shell that refuses new windows
  // answers null, and that falls back to the old same-tab walk, so the
  // sign-in still completes there.
  function openSigninTab(url) {
    let win = null;
    try { win = window.open(url, '_blank'); } catch (e) { win = null; }
    if (!win) { location.href = url; return; }
    // Sever the opener. A sign-in tab that still points back at this page
    // is treated as a popup by the Spotify page (and by Google behind it),
    // which finishes through window.opener instead of in place — the flow
    // must look like a plain tab, exactly what it was when it still ran
    // here. COOP may sever the handle after navigation; completion is
    // detected through same-origin storage rather than window.closed.
    try { win.opener = null; } catch (e) {}
    loginTab = win;
    watchSignin(win);
  }

  // A Shell app quits only when its last window is gone, so the sign-in
  // tab would keep the whole app alive after the main window is closed.
  // pagehide fires on a close and on a reload/navigation alike — either
  // way the sign-in this tab belongs to is over and the tab has nothing
  // left to show, so it closes itself through the handle it kept.
  window.addEventListener('pagehide', () => {
    try {
      if (loginTab) loginTab.close();
    } catch (e) {}
  });

  // This tab stays behind: poll until the sign-in tab has put the tokens
  // into the app JSON state, then boot the player here. Google and
  // Spotify may sever the WindowProxy through COOP while the login page is
  // still open, so window.closed is not a cancellation signal. The callback
  // closes its own window; the retained handle is only a best-effort cleanup.
  function finishSignin(win) {
    if (loginWatch) { clearInterval(loginWatch); loginWatch = null; }
    loginTab = null;
    try { if (win) win.close(); } catch (e) {}
    bootAfterLogin();
  }

  function cancelSignin() {
    if (loginWatch) { clearInterval(loginWatch); loginWatch = null; }
    loginTab = null;
    try { window.TmgJsonState.removeItem(VERIFIER_KEY); } catch (e) {}
    setLabel('Spotify', 'Spotify sign-in was cancelled — click to retry', false, 'cancelled');
  }

  // The native shell reports WebContents closure because Spotify's COOP
  // response can sever the JavaScript window handle before the user closes it.
  window.addEventListener('tmg-spotify-login-cancelled', async () => {
    if (!loginWatch) return;
    await window.TmgJsonState.refresh().catch(() => {});
    if (!loginWatch) return;
    if (readAuth()) {
      finishSignin(loginTab);
      return;
    }
    cancelSignin();
  });

  // Also catches a successful callback after the polling timeout. Refreshes
  // from another editor window must not restart an already running player.
  window.addEventListener('tmg-json-state-change', ({detail:event}) => {
    if (event.key === AUTH_KEY && event.newValue && !pollTimer && readAuth()) {
      finishSignin(loginTab);
    }
  });

  function watchSignin(win) {
    if (loginWatch) { clearInterval(loginWatch); loginWatch = null; }
    setLabel('Connecting…', 'Finish the Spotify sign-in in the new tab', false, 'connecting');
    let left = LOGIN_WATCH_S;
    loginWatch = setInterval(() => {
      if (readAuth()) {
        finishSignin(win);
        return;
      }
      if (--left <= 0) {
        clearInterval(loginWatch); loginWatch = null;
        loginTab = null;
        if (!readAuth()) {
          setLabel('Spotify', 'Spotify sign-in was cancelled — click to retry', false, 'cancelled');
        }
      }
    }, 1000);
  }

  // ?code= / ?error= arrive at http://127.0.0.1 (the registered redirect
  // URI — Spotify refuses the "localhost" alias); index.html hands them
  // straight to /spotify-login.html, which relays itself to localhost and
  // exchanges the code there. ?spotify=connect continues a sign-in
  // started while sitting on 127.0.0.1. Returns false (keep going on
  // this page) or 'connect' (open the dialog here).
  async function handleRedirect() {
    const p = new URLSearchParams(location.search);
    const code = p.get('code');
    const err = p.get('error');
    const wantsConnect = p.get('spotify') === 'connect';
    if (!code && !err && !wantsConnect) return false;
    stripAuthParams();

    if (err) {
      setLabel('Spotify', 'Spotify sign-in was cancelled — click to retry', false, 'cancelled');
      return false;
    }
    if (code) {
      const verifier = window.TmgJsonState.getItem(VERIFIER_KEY) || '';
      try { window.TmgJsonState.removeItem(VERIFIER_KEY); } catch (e) {}
      if (!verifier) return false;
      overrideState('connecting', 'Completing Spotify sign-in');
      try {
        await exchangeCode(code, verifier);   // tokens land on this origin
      } catch (e) {
        setLabel('Spotify', 'Spotify sign-in failed — click for fix instructions', false, 'failed');
        return false;
      }
      // The tab the user came from sees the tokens on its next check and
      // closes this one (see watchSignin) — nothing left to do here.
      return false;                          // stay — init fetches the song now
    }
    return 'connect';
  }

  function onClick() {
    // Error states open the fix overlay — never open.spotify.com.
    if (statusState === 'premium' || statusState === 'reconnect' ||
        statusState === 'failed' || statusState === 'nodevice') {
      renderHelp(statusState);
      return;
    }
    if (statusState === 'connecting' || statusState === 'loading') return;
    if (statusState === 'retry') { fetchPlaying(true); return; }

    const auth = readAuth();
    if (!auth) { startConnect(); return; }   // 'disconnected' / 'cancelled'
    // Tokens are here but this tab never booted the player: the sign-in
    // finished in another tab, or the tokens landed after the sign-in tab
    // was closed. A click is how the user asks for the player back.
    if (!pollTimer) { bootAfterLogin(); return; }
    // Connected + a track (or nothing) on screen: do not open Spotify —
    // the status label is not a link.
  }

  async function init() {
    const e = el();
    if (!e) return;
    e.addEventListener('click', onClick);

    // Both controls start locked; boot unlocks Next first, then Play.
    // Do not trust a restored nextBlocked=true — the first /queue reply
    // is ground truth (stale window.TmgJsonState used to pin Next forever).
    nextBlocked = false;
    nextReady = false;
    playReady = false;
    bootReady = false;
    setNextBlocked(false);

    // Favorite stays Loading until the first fetch + Saved-check finish.
    favReady = false;
    updateFavBtn();
    updateControls();

    const btnPlay = document.getElementById('spotify-play');
    const btnNext = document.getElementById('spotify-next');
    if (btnPlay) btnPlay.addEventListener('click', () => {
      if (btnPlay.disabled || btnPlay.classList.contains('disabled')) return;
      playerCommand(isPlaying ? 'pause' : 'play');
    });
    if (btnNext) btnNext.addEventListener('click', () => {
      if (btnNext.classList.contains('disabled')) return;
      playerCommand('next');
    });
    const btnDevice = document.getElementById('spotify-device');
    if (btnDevice) btnDevice.addEventListener('click', openDeviceDialog);

    const volSlider = document.getElementById('spotify-volume');
    if (volSlider) {
      volSlider.value = String(readVolume());
      volSlider.style.setProperty('--vol', String(readVolume()));
      let volTimer = 0;
      volSlider.addEventListener('input', () => {
        if (volSlider.disabled) return;
        const v = Math.max(0, Math.min(100, Number(volSlider.value) || 0));
        volSlider.style.setProperty('--vol', String(v));
        saveVolume(v);
        // Debounced — the input event fires for every pixel of a drag.
        clearTimeout(volTimer);
        volTimer = setTimeout(() => applyVolume(v), 120);
      });
    }

    const btnLogout = document.getElementById('spotify-logout');
    if (btnLogout) btnLogout.addEventListener('click', () => {
      window.showConfirm('Sign out of Spotify?').then(ok => {
        if (!ok) return;
        clearAuth();                 // token + poll + in-browser player
        setTrackUrl('');
        setLabel('Spotify', 'Not connected — click to connect Spotify', false, 'disconnected');
      });
    });

    const btnFav = document.getElementById('spotify-fav');
    if (btnFav) btnFav.addEventListener('click', () => {
      if (btnFav.disabled || !favReady) return;  // still loading
      if (!favUriCache) { flashFavTip('Nothing to save yet — play a track first'); return; }
      toggleFavorite();
    });

    const btnMusic = document.getElementById('spotify-music');
    if (btnMusic) btnMusic.addEventListener('click', () => {
      if (btnMusic.disabled || !playReady || !readAuth()) return;
      openMusicDialog();
    });

    const pending = await handleRedirect();
    if (pending === 'connect') { startConnect(); return; }
    if (!readAuth()) {
      // handleRedirect may have just set 'failed' / 'cancelled' — keep it.
      if (!statusState) {
        setLabel('Spotify', 'Not connected — click to connect Spotify', false, 'disconnected');
      }
      updateControls();   // hides Log out while there is no session
      return;
    }
    bootAfterLogin();
  }

  // Boots the player once the tokens exist — from init() on a fresh load,
  // and from the tab that stayed behind while the sign-in ran in a tab of
  // its own (see watchSignin).
  function bootAfterLogin() {
    // The granted scope must cover the current request list: a token
    // issued before the SDK/library scopes can never pass Spotify's
    // check_scope probe (403 → no "ready" → no auto device select), so
    // ask for the update once instead of failing silently in a loop.
    const auth0 = readAuth();
    if (!scopeCovers(auth0 && auth0.scope)) {
      requireReconnect();
      updateControls();
      return;
    }
    updateControls();      // shows Log out right away when a session exists
    // First paint after login: status says Loading, Favorite is locked,
    // Music stays inert until bootReady below. Next/Play stay locked
    // until the boot sequence unlocks Next first, then Play.
    bootReady = false;
    nextReady = false;
    playReady = false;
    nextBlocked = false;
    setNextBlocked(false);
    favReady = false;
    favSaved = false;
    updateFavBtn();
    setLabel('Loading…', 'Loading Spotify…', false, 'loading');
    updateControls();
    startPoll();
    (async () => {
      try {
        await fetchPlaying(true);
      } catch (e) { /* keep locked — no unlock on error */ }
      bootReady = true;
      // Fresh queue answer after boot (bypass the 4s throttle). An
      // unknown reply must not keep a stale blocked pin on Next.
      queueAt = 0;
      const queueOk = await fetchQueueState();
      if (!queueOk) setNextBlocked(false);
      // 1) Next unlocks first (Play/Music still locked).
      nextReady = true;
      updateControls();
      // 2) Only if Next actually unlocked → open Play + Music together.
      setTimeout(() => {
        const next = document.getElementById('spotify-next');
        if (!next || next.disabled) return;  // dead-end queue / not ready
        playReady = true;
        updateControls();
      }, 150);
      if (favUriCache) {
        // Re-lock before the definitive check (setTrackUrl may have
        // unlocked a moment earlier with a racing contains reply).
        favReady = false;
        updateFavBtn();
        const v = ++favVersion;
        checkFavState(favUriCache, v);   // unlocks only on array reply
      } else {
        // First load with nothing on screen — stay Loading (never
        // flip to Favorite). A real track unlocks via setTrackUrl
        // + contains; this branch only keeps Music free of a false
        // "Favorite" while Spotify is still settling.
        favReady = false;
        updateFavBtn();
        updateControls();
      }
    })();

    // Default playback target: this browser. Start the Web Playback
    // SDK and move playback here on load — no click needed. Spotify's
    // device list can lag a beat behind the SDK's "ready" event, so the
    // first transfer often answers 404 — retry with backoff instead of
    // giving up. Auth/permission answers are final (no retry) and the
    // 403/premium case already surfaces through the status label.
    (async () => {
      try {
        const id = await ensureWebPlayer();
        for (let attempt = 1; attempt <= 5; attempt++) {
          if (attempt > 1) await new Promise(res => setTimeout(res, 1200 * attempt));
          const r = await transferPlayback(id, false);
          if (r.ok) {
            deviceSelected = true;
            updateControls();
            recheckFavAfterDevice();   // login + default device ready
            const deviceBtn = document.getElementById('spotify-device');
            if (deviceBtn) deviceBtn.setAttribute('data-tip', 'Device: this browser — click to change');
            return;
          }
          if (r.problem === 'expired' || r.problem === 'scope' ||
              r.problem === 'premium' || r.problem === 'forbidden') return;
        }
      } catch (e) { /* SDK unavailable — the device dialog explains */ }
    })();
  }

  init();
})().catch(() => {});
