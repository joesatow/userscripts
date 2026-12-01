// ==UserScript==
// @name         Unwall
// @namespace    joesatow-unwall
// @version      1.0
// @description  Removes "turn off your ad blocker" walls on every site ("We noticed that ads aren't being displayed", Admiral's "Continue without disabling", "Ad blocker detected"), then turns scrolling back on and unblurs the page. Add #unwall-off to a page's address to turn it off for that site.
// @match        *://*/*
// @run-at       document-start
// @grant        none
// @inject-into  auto
// @updateURL    https://raw.githubusercontent.com/joesatow/userscripts/main/unwall.user.js
// @downloadURL  https://raw.githubusercontent.com/joesatow/userscripts/main/unwall.user.js
// ==/UserScript==

// How it decides something is an ad-blocker wall (kept tight so normal
// pop-ups, menus and sign-in boxes are never touched):
//   1. it says one of the fixed phrases below ("disable your ad blocker",
//      "we noticed that ads aren't being displayed", ...), and
//   2. it sits on top of the page (pinned, or a raised layer), and
//   3. it says little (an article about ad blockers is long and isn't pinned).
// Once one is found on a page, the script also undoes what came with it:
// the dimmed backdrop, frozen scrolling, blur, and blocked taps.

(function () {
  'use strict';

  // ---- Per-site off switch (#unwall-off / #unwall-on in the address) ----
  const OFF_KEY = 'unwall-off';
  try {
    if (location.hash.includes('unwall-off')) localStorage.setItem(OFF_KEY, '1');
    if (location.hash.includes('unwall-on')) localStorage.removeItem(OFF_KEY);
    if (localStorage.getItem(OFF_KEY) === '1') return;
  } catch (e) {}

  const IS_TOP = window.top === window;

  // ---- Troubleshooting panel (#unwall-debug, stays on for the tab) ----
  let debugOn = false;
  try {
    if (location.hash.includes('unwall-debug')) sessionStorage.setItem('unwall-debug', '1');
    debugOn = sessionStorage.getItem('unwall-debug') === '1';
  } catch (e) {}
  const debugLines = [];
  let debugBox = null;
  function describe(el) {
    if (!el || !el.tagName) return '';
    const cls = typeof el.className === 'string' && el.className.trim() ? '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.') : '';
    return (el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + cls).slice(0, 80);
  }
  function note(what, el) {
    if (!debugOn || !IS_TOP) return;
    debugLines.push(what + (el ? ': ' + describe(el) : ''));
    if (debugLines.length > 30) debugLines.shift();
    if (!document.body) return;
    if (!debugBox || !debugBox.isConnected) {
      debugBox = document.createElement('div');
      debugBox.setAttribute('data-unwall-ui', '');
      debugBox.setAttribute('style', 'position:fixed;left:6px;right:6px;top:6px;z-index:2147483647;max-height:35vh;overflow:auto;' +
        'background:rgba(0,0,0,.85);color:#9f9;font:11px/1.35 monospace;padding:6px 8px;border-radius:6px;white-space:pre-wrap;word-break:break-all');
      document.body.appendChild(debugBox);
    }
    debugBox.textContent = '[Unwall] ' + location.hostname + '\n' + debugLines.join('\n');
  }

  // =====================================================================
  // Phrases. Any one of these, in something pinned over the page.
  // =====================================================================
  const AB = "ad[\\s-]?block(?:er|ing)?s?";      // ad blocker, adblock, ad-blocking...
  const YOU_RE = "you(?:['’]re| are)";
  const STRONG = new RegExp([
    "we noticed (?:that )?(?:the )?ads (?:are not|aren['’]?t) (?:being )?(?:displayed|showing|loading)",
    "ads (?:are not|aren['’]?t) being displayed",
    YOU_RE + " (?:currently )?using (?:an? )?(?:" + AB + "|ad[\\s-]?blocking (?:software|extension))",
    "(?:looks|seems) like (?:you(?:['’]re| are| have)|your browser(?: is)?) (?:using |an? )?(?:an? )?" + AB,
    "\\b" + AB + " (?:has been |was )?(?:detected|enabled|is (?:enabled|active|on|turned on|running))",
    "(?:disable|turn off|pause|deactivate|switch off) (?:your |the |any |all )?" + AB,
    "(?:whitelist|allowlist|white-list) (?:us|this (?:site|website|page|domain)|our (?:site|website))",
    "add (?:us|this (?:site|website|domain)|our (?:site|website)) to (?:your|the) (?:" + AB + "['’]?s? )?(?:allow|white|exception)[\\s-]?list",
    "continue without (?:disabling|supporting|allowing|whitelisting|turning off)",
    "allow ads on (?:this|our) (?:site|website|page)",
    "(?:i['’]?ve|i have) (?:now )?(?:disabled|turned off|paused) (?:my |the )?" + AB,
    "(?:i['’]?ve|i have) (?:now )?(?:allowed ads|whitelisted)",
    "(?:support|help) us by (?:disabling|turning off|pausing|allowing ads|whitelisting)",
    AB + " (?:is |are |may be )?(?:blocking|preventing|interfering)",
    "using an? ad[\\s-]?block(?:er|ing)? (?:extension|software|browser)",
  ].join('|'), 'i');
  // Cheap first look before running the full phrase list
  const HINT = /ad[\s-]?block|allow ads|ads (?:are not|aren)|without disabling|whitelist|allowlist/i;

  // Walls are short. More text than this is page content, not a wall.
  const MAX_TEXT = 2500;

  const norm = (s) => (s || '').replace(/\s+/g, ' ').trim();
  const parentOf = (n) => n.parentElement || (n.parentNode && n.parentNode.host) || null;
  const isPage = (n) => !n || n === document.documentElement || n === document.body || n === document.head;

  // Text including open shadow roots (some walls draw inside one)
  function deepText(el, budget) {
    let t = el.textContent || '';
    budget = budget || { n: 400 };
    const visit = (root) => {
      if (budget.n-- <= 0) return;
      if (root.shadowRoot) {
        t += ' ' + (root.shadowRoot.textContent || '');
        for (const c of root.shadowRoot.querySelectorAll('*')) { if (c.shadowRoot) visit(c); if (budget.n <= 0) break; }
      }
    };
    visit(el);
    if (el.querySelectorAll && t.length < MAX_TEXT * 4) {
      for (const c of el.querySelectorAll('*')) { if (c.shadowRoot) visit(c); if (budget.n <= 0) break; }
    }
    return norm(t);
  }

  // The wording outside links (a menu listing "How to disable your ad
  // blocker" as an article is not a wall)
  function wordsNoLinks(el, text) {
    let t = text;
    for (const a of el.querySelectorAll('a[href]')) {
      const at = norm(a.textContent);
      if (at) t = t.split(at).join(' ');
    }
    return t;
  }

  // =====================================================================
  // Styles (in place before the page draws)
  // =====================================================================
  const style = document.createElement('style');
  style.setAttribute('data-unwall-ui', '');
  style.textContent = `
    [data-unwall] { display: none !important; }
    /* Google's ad-block recovery message */
    .fc-ab-root { display: none !important; }
    [data-unwall-scroll] { overflow-y: auto !important; touch-action: auto !important; }
    [data-unwall-unfix] { position: static !important; top: auto !important; }
    [data-unwall-unblur] { filter: none !important; }
    [data-unwall-tap] { pointer-events: auto !important; user-select: auto !important; -webkit-user-select: auto !important; }
  `;
  function placeStyle() {
    const parent = document.head || document.documentElement;
    if (parent && style.parentNode !== parent) parent.appendChild(style);
  }
  placeStyle();

  // =====================================================================
  // Finding the wall
  // =====================================================================
  function zIndex(cs) { const z = parseInt(cs.zIndex, 10); return isNaN(z) ? 0 : z; }

  // The outermost box around `el` that is pinned over the page and still short.
  // Returns null when `el` isn't inside anything on top of the page.
  function overlayRoot(el) {
    let root = null;
    for (let n = el; n && !isPage(n); n = parentOf(n)) {
      if (n.nodeType !== 1) continue;
      const cs = getComputedStyle(n);
      const onTop = cs.position === 'fixed' ||
        (n.tagName === 'DIALOG' && n.open) ||
        ((cs.position === 'absolute' || cs.position === 'sticky') && zIndex(cs) >= 100);
      if (!onTop) continue;
      if (deepText(n).length > MAX_TEXT) break;
      root = n;
    }
    return root;
  }

  // Big enough to be a wall (a pinned header or a thin bar is not)
  function wallish(root) {
    if (root.tagName === 'DIALOG' || root.getAttribute('aria-modal') === 'true' || root.getAttribute('role') === 'dialog') return true;
    const r = root.getBoundingClientRect();
    return r.width >= innerWidth * 0.4 && r.height >= innerHeight * 0.15;
  }

  let wallSeen = false;     // a visible wall was removed on this page
  const suspects = new Set(); // wall wording not yet pinned over the page (may be styled a moment later)

  function hideWall(root, why, known) {
    if (!root || root.hasAttribute('data-unwall') || root.hasAttribute('data-unwall-ui')) return;
    const r = root.getBoundingClientRect();
    const visible = known || (r.width > 0 && r.height > 0);
    // A modal <dialog> makes the rest of the page untappable until it is closed
    const dialogs = root.tagName === 'DIALOG' ? [root] : Array.from(root.querySelectorAll('dialog[open]'));
    for (const d of dialogs) { try { d.close(); } catch (e) {} }
    root.setAttribute('data-unwall', '');
    note('wall (' + why + ')', root);
    if (visible) startCleanup();
  }

  // Checks an element whose text may hold wall wording
  function checkElement(el) {
    if (!el || el.nodeType !== 1 || el.closest('[data-unwall],[data-unwall-ui]')) return;
    // A link to an article ("How to disable your ad blocker") is not a wall
    if (el.closest('a[href]')) return;
    // Climb to the smallest box that holds a whole phrase (phrases can span tags)
    let box = el;
    let text = norm(box.textContent);
    while (!STRONG.test(wordsNoLinks(box, text))) {
      const up = parentOf(box);
      if (!up || isPage(up)) return;
      box = up;
      text = norm(box.textContent);
      if (text.length > MAX_TEXT) return;
    }
    if (text.length > MAX_TEXT) return;
    const root = overlayRoot(box);
    if (root && wallish(root)) { suspects.delete(box); hideWall(root, 'wording'); }
    else suspects.add(box);
  }

  // Looks inside newly added content for wall wording
  function scanNode(node) {
    if (node.nodeType === 3) {
      if (HINT.test(node.data) && node.parentElement) checkElement(node.parentElement);
      return;
    }
    if (node.nodeType !== 1 || node.hasAttribute('data-unwall-ui')) return;
    if (node.shadowRoot) {
      // Drawn inside a shadow root: read it there
      const st = deepText(node);
      if (st.length <= MAX_TEXT && STRONG.test(wordsNoLinks(node, st))) {
        const root = overlayRoot(node);
        if (root && wallish(root)) { hideWall(root, 'wording'); return; }
      }
    }
    const t = node.textContent || '';
    if (!HINT.test(t)) return;
    if (t.length <= MAX_TEXT) {
      // Start from the text itself so the smallest wording box is found
      const w = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
      for (let n = w.nextNode(); n; n = w.nextNode()) {
        if (HINT.test(n.data)) { checkElement(n.parentElement); if (node.hasAttribute('data-unwall')) return; }
      }
    } else {
      // Big chunk (page content): only look at short text pieces with the hint
      const w = document.createTreeWalker(node, NodeFilter.SHOW_TEXT, {
        acceptNode: (n) => (n.data.length < 600 && HINT.test(n.data)) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP,
      });
      let count = 0;
      for (let n = w.nextNode(); n && count < 40; n = w.nextNode(), count++) checkElement(n.parentElement);
    }
  }

  function recheckSuspects() {
    for (const s of suspects) {
      if (!s.isConnected) { suspects.delete(s); continue; }
      const root = overlayRoot(s);
      if (root && wallish(root)) { suspects.delete(s); hideWall(root, 'wording'); }
    }
  }

  // Whatever covers the middle of the screen: catches walls drawn inside
  // shadow roots or that got past the checks above
  function checkScreen() {
    if (!document.body || !document.elementsFromPoint) return;
    const w = innerWidth, h = innerHeight;
    for (const [x, y] of [[w / 2, h / 2], [w / 2, h * 0.3], [w / 2, h * 0.7]]) {
      const stack = document.elementsFromPoint(x, y).slice(0, 4);
      for (const top of stack) {
        if (isPage(top)) break;
        if (top.closest('[data-unwall-ui]')) continue;
        // Find the outermost pinned box above this point, then read it
        let pinned = null;
        for (let n = top; n && !isPage(n); n = parentOf(n)) {
          if (n.nodeType === 1 && getComputedStyle(n).position === 'fixed') pinned = n;
        }
        if (!pinned || !wallish(pinned)) continue;
        const text = deepText(pinned);
        if (text.length <= MAX_TEXT && STRONG.test(wordsNoLinks(pinned, text))) { hideWall(pinned, 'covering screen'); return; }
        // A pinned app shell holding the whole page: look at the box at this point instead
        if (text.length > MAX_TEXT) {
          for (let n = top; n && n !== pinned; n = parentOf(n)) {
            if (n.nodeType !== 1) continue;
            const t = deepText(n);
            if (t.length > MAX_TEXT) break;
            if (STRONG.test(wordsNoLinks(n, t))) { const root = overlayRoot(n); if (root && wallish(root)) { hideWall(root, 'covering screen'); return; } }
          }
        }
      }
    }
  }

  // =====================================================================
  // Cleanup after a wall: backdrop, scrolling, blur, taps
  // =====================================================================
  const vw = () => innerWidth, vh = () => innerHeight;

  function hasPaint(cs) {
    const bg = cs.backgroundColor;
    const alpha = /rgba?\(([^)]+)\)/.exec(bg);
    const seeThrough = !alpha || (alpha[1].split(',').length === 4 && parseFloat(alpha[1].split(',')[3]) === 0) || bg === 'transparent';
    return !seeThrough || cs.backgroundImage !== 'none' ||
      (cs.backdropFilter && cs.backdropFilter !== 'none') || (cs.webkitBackdropFilter && cs.webkitBackdropFilter !== 'none');
  }

  // Dimmed or blurred full-screen layers with nothing in them
  function removeBackdrops() {
    if (!document.body) return;
    const seen = new Set();
    const candidates = [];
    // The topmost thing on screen, or anything raised high over the page
    const topmost = new Set();
    for (const x of [vw() / 2, vw() * 0.1, vw() * 0.9]) {
      const stack = document.elementsFromPoint(x, vh() / 2).filter((e) => !e.closest('[data-unwall-ui]'));
      if (stack[0]) { candidates.push(stack[0]); topmost.add(stack[0]); }
    }
    for (const el of document.querySelectorAll('body > *')) candidates.push(el);
    for (const el of candidates) {
      if (seen.has(el) || isPage(el) || el.hasAttribute('data-unwall') || el.closest('[data-unwall-ui]')) continue;
      seen.add(el);
      const cs = getComputedStyle(el);
      if (cs.position !== 'fixed' && cs.position !== 'absolute') continue;
      const r = el.getBoundingClientRect();
      if (r.width < vw() * 0.85 || r.height < vh() * 0.85) continue;
      if (norm(el.textContent).length > 40) continue;
      if (el.querySelector('video, img, iframe, canvas, svg, input, button, a[href]')) continue;
      if (!hasPaint(cs) || parseFloat(cs.opacity) === 0) continue;
      // Not a fixed background picture behind the page
      if (!topmost.has(el) && zIndex(cs) < 100) continue;
      el.setAttribute('data-unwall', '');
      note('backdrop', el);
    }
  }

  let savedY = null;
  function unlockPage(quick) {
    for (const el of [document.documentElement, document.body]) {
      if (!el) continue;
      const cs = getComputedStyle(el);
      if (/hidden|clip/.test(cs.overflowY) && !el.hasAttribute('data-unwall-scroll')) {
        el.setAttribute('data-unwall-scroll', ''); note('scrolling on', el);
      }
      if (cs.position === 'fixed' && !el.hasAttribute('data-unwall-unfix')) {
        // Pages freeze by pinning the body and shifting it up; go back to that spot
        const top = parseInt(cs.top, 10);
        if (!isNaN(top) && top < 0) savedY = -top;
        el.setAttribute('data-unwall-unfix', ''); note('unpinned', el);
        if (savedY) window.scrollTo(0, savedY);
      }
      if ((cs.pointerEvents === 'none' || cs.userSelect === 'none' || cs.webkitUserSelect === 'none') && !el.hasAttribute('data-unwall-tap')) {
        el.setAttribute('data-unwall-tap', ''); note('taps on', el);
      }
    }
    if (document.body && !quick) {
      for (const el of document.querySelectorAll('body > [inert], body > * > [inert]')) {
        if (!el.hasAttribute('data-unwall') && !el.closest('[data-unwall]')) { el.removeAttribute('inert'); note('inert removed', el); }
      }
      // Big page sections made untappable while the wall was up
      for (const el of document.querySelectorAll('body > *, body > * > *')) {
        if (el.hasAttribute('data-unwall') || el.hasAttribute('data-unwall-tap') || el.closest('[data-unwall-ui]')) continue;
        if (getComputedStyle(el).pointerEvents === 'none' && el.getBoundingClientRect().height > vh() * 0.5 && norm(el.textContent).length > 200) {
          el.setAttribute('data-unwall-tap', ''); note('taps on', el);
        }
      }
    }
  }

  function unblur() {
    if (!document.body) return;
    const all = document.body.getElementsByTagName('*');
    const els = [document.documentElement, document.body];
    for (let i = 0; i < all.length && i < 6000; i++) els.push(all[i]);
    for (const el of els) {
      if (el.hasAttribute('data-unwall-unblur') || el.hasAttribute('data-unwall')) continue;
      const f = getComputedStyle(el).filter;
      if (f && f.includes('blur')) { el.setAttribute('data-unwall-unblur', ''); note('unblurred', el); }
    }
  }

  function cleanup() { removeBackdrops(); unlockPage(); unblur(); }

  let cleanupTimers = [];
  function startCleanup() {
    wallSeen = true;
    cleanup();
    // Sites often freeze or blur the page a moment after the wall appears
    cleanupTimers.forEach(clearTimeout);
    cleanupTimers = [300, 1000, 2500, 5000].map((ms) => setTimeout(cleanup, ms));
  }

  // =====================================================================
  // Walls inside a frame (some vendors draw the message in an iframe)
  // =====================================================================
  const MSG = 'unwall:frame-wall';
  if (!IS_TOP) {
    let told = false;
    const checkFrame = () => {
      if (told || !document.body) return;
      const t = deepText(document.body);
      if (t.length <= MAX_TEXT && STRONG.test(wordsNoLinks(document.body, t))) {
        told = true;
        try { parent.postMessage(MSG, '*'); } catch (e) {}
      }
    };
    new MutationObserver(checkFrame).observe(document, { childList: true, subtree: true, characterData: true });
    document.addEventListener('DOMContentLoaded', checkFrame);
  }
  window.addEventListener('message', (e) => {
    if (e.data !== MSG || !e.source) return;
    for (const f of document.querySelectorAll('iframe, frame')) {
      if (f.contentWindow !== e.source) continue;
      hideWall(overlayRoot(f) || f, 'frame');
      // If the frame itself is the wall, keep the next frame up informed too
      if (!IS_TOP && overlayRoot(f)) { try { parent.postMessage(MSG, '*'); } catch (err) {} }
    }
  });

  // =====================================================================
  // Watching the page
  // =====================================================================
  const observer = new MutationObserver((records) => {
    placeStyle();
    for (const rec of records) {
      if (rec.type === 'attributes') continue; // only a cue to look at suspects again
      if (rec.type === 'characterData') { if (HINT.test(rec.target.data || '')) scanNode(rec.target); continue; }
      for (const n of rec.addedNodes) scanNode(n);
    }
    if (suspects.size) recheckSuspects();
    if (wallSeen) {
      // Re-freezing or re-blurring right away gets undone before it shows
      unlockPage(true);
    }
  });
  // Attribute changes matter only for wording already found (a hidden wall being shown)
  observer.observe(document, { childList: true, subtree: true, characterData: true,
    attributes: true, attributeFilter: ['open', 'class', 'style', 'hidden'] });

  function tick() {
    if (document.hidden) return;
    if (suspects.size) recheckSuspects();
    checkScreen();
    // Google's ad-block message (hidden by style above; still unfreeze the page)
    const fc = document.querySelector('.fc-ab-root:not([data-unwall])');
    if (fc) hideWall(fc, 'Google ad-block message', true);
    if (wallSeen) unlockPage();
  }
  setInterval(tick, 500);
  document.addEventListener('DOMContentLoaded', () => { if (document.body) scanNode(document.body); tick(); });
  window.addEventListener('load', tick);
})();
