// ==UserScript==
// @name         Begone
// @namespace    cookie-banner-begone
// @version      2.0
// @description  One clean-up for every site: answers cookie banners ("Reject all"), removes "turn off your ad blocker" walls, "log in for full access" / "create an account" pop-ups and floating chat bubbles, then turns scrolling back on and unblurs the page. Add #begone-off to a page's address to turn it off for that site.
// @match        *://*/*
// @run-at       document-start
// @grant        none
// @inject-into  auto
// @updateURL    https://raw.githubusercontent.com/joesatow/userscripts/main/begone.user.js
// @downloadURL  https://raw.githubusercontent.com/joesatow/userscripts/main/begone.user.js
// ==/UserScript==

// Formerly Cookie Banner Begone, now also Unwall plus two new parts:
//   1. Cookie banners   clicks "Reject all" / "Necessary only", else hides
//   2. Ad-blocker walls "We noticed that ads aren't being displayed" ...
//   3. Log-in nags      "For full access, log into your account",
//                       "Create your account", "Continue with Google" ...
//   4. Chat bubbles     Intercom, Drift, Zendesk, HubSpot, Crisp, Tawk and
//                       other "Chat with us" / "Messages" launchers
//
// Things it never touches: menus and pop-ups you opened yourself (a tap or
// click just before they appeared, or hovering "Log in" / "Account"), any
// page whose address is a sign-in, sign-up or account page, and sites where
// messaging is the point (X, Facebook, LinkedIn, Gmail...) for chat bubbles.
//
// Per site:  #begone-off  turn it off       #begone-on  turn it back on
//            #begone-debug list what it removed on this tab (#begone-nodebug)
// Clicking a "Chat with us" / "Contact support" link on a page brings that
// site's chat back until the page is reloaded.

(function () {
  'use strict';

  // ---- Settings ----
  // Cookie banners. 'reject': click "Reject all" / "Necessary only" when
  // offered, else hide. 'hide': never click anything, just hide.
  // 'accept': click "Accept all" (fewest "enable cookies to view" gaps).
  const ANSWER = 'reject';
  const WALLS = true;       // ad-blocker walls
  const LOGIN_NAGS = true;  // "log in / sign up for full access" pop-ups
  const CHAT = true;        // floating chat bubbles and their pop-up greetings

  // ---- Per-site off switch ----
  const ls = (k) => { try { return localStorage.getItem(k) === '1'; } catch (e) { return false; } };
  try {
    const h = location.hash;
    if (h.includes('begone-off')) localStorage.setItem('begone-off', '1');
    if (h.includes('begone-on')) {
      // Also clears the old per-script switches (Unwall, Cookie Banner Begone)
      ['begone-off', 'unwall-off', 'cookies-off'].forEach((k) => localStorage.removeItem(k));
    }
  } catch (e) {}
  if (ls('begone-off')) return;
  // Old switches still turn off their own part
  const COOKIES_ON = !ls('cookies-off');
  const WALLS_ON = WALLS && !ls('unwall-off');

  const IS_TOP = window.top === window;
  const HOST = location.hostname.replace(/^www\./, '');

  // =====================================================================
  // Troubleshooting panel (#begone-debug, stays on for the tab)
  // =====================================================================
  let debugOn = false;
  try {
    if (location.hash.includes('begone-nodebug')) sessionStorage.removeItem('begone-debug');
    else if (location.hash.includes('begone-debug')) sessionStorage.setItem('begone-debug', '1');
    debugOn = sessionStorage.getItem('begone-debug') === '1';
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
      debugBox.setAttribute('data-begone-ui', '');
      debugBox.setAttribute('style', 'position:fixed;left:6px;right:6px;top:6px;z-index:2147483647;max-height:35vh;overflow:auto;' +
        'background:rgba(0,0,0,.85);color:#9f9;font:11px/1.35 monospace;padding:6px 8px;border-radius:6px;white-space:pre-wrap;word-break:break-all;pointer-events:none');
      document.body.appendChild(debugBox);
    }
    debugBox.textContent = '[Begone] ' + location.hostname + '\n' + debugLines.join('\n');
  }

  // =====================================================================
  // Shared helpers
  // =====================================================================
  const norm = (s) => (s || '').replace(/\s+/g, ' ').trim();
  const textOf = (el) => norm(el.innerText || el.textContent || '');
  const parentOf = (n) => n.parentElement || (n.parentNode && n.parentNode.host) || null;
  const isPage = (n) => !n || n === document.documentElement || n === document.body || n === document.head;
  const isMine = (el) => !!(el && el.closest && el.closest('[data-begone],[data-begone-ui]'));
  function zIndex(cs) { const z = parseInt(cs.zIndex, 10); return isNaN(z) ? 0 : z; }
  const vw = () => innerWidth, vh = () => innerHeight;

  // Hides something for good (kept hidden even if the site re-shows it)
  function hide(el, why) {
    if (!el || el.hasAttribute('data-begone')) return;
    el.setAttribute('data-begone', why);
    note(why, el);
  }

  // ---- What you did last (so pop-ups you opened yourself are left alone) ----
  let lastTap = 0;        // any real tap, click or key
  let lastAccountTap = 0; // a tap or hover on "Log in", "Sign up", "Account"...
  const ACCOUNT_WORDS = /log ?in|sign ?in|sign ?up|register|account|profile|join|subscribe|my /i;
  const ACCOUNT_HREF = /log-?in|sign-?in|sign-?up|register|account|auth|profile/i;
  const CHAT_INTENT = /\b(chat|message us|contact (us|support)|talk to|live (agent|support|help)|get help|customer (service|support)|support)\b/i;
  function controlOf(t) {
    return t && t.closest ? t.closest('a, button, [role="button"], [role="menuitem"], [aria-haspopup], [aria-expanded], summary, label, li') : null;
  }
  function labelOf(c) {
    return norm(c.getAttribute('aria-label') || c.getAttribute('title') || c.textContent || c.value || '').slice(0, 80);
  }
  function onTap(e) {
    if (!e.isTrusted) return;
    lastTap = Date.now();
    const c = controlOf(e.target);
    if (!c) return;
    const label = labelOf(c);
    if ((label.length <= 40 && ACCOUNT_WORDS.test(label)) || ACCOUNT_HREF.test(c.getAttribute('href') || '')) lastAccountTap = Date.now();
    if (e.type === 'click' && label.length <= 60 && CHAT_INTENT.test(label) && !isMine(c)) {
      // You asked for the chat: let this site's chat show until reload
      document.documentElement.classList.add('begone-chat-ok');
      chatAllowed = true;
      for (const el of document.querySelectorAll('[data-begone="chat bubble"]')) el.removeAttribute('data-begone');
      note('chat allowed (you clicked "' + label.slice(0, 30) + '")');
    }
  }
  function onHover(e) {
    if (!e.isTrusted) return;
    const c = controlOf(e.target);
    if (!c) return;
    const label = labelOf(c);
    if ((label.length <= 40 && ACCOUNT_WORDS.test(label)) || ACCOUNT_HREF.test(c.getAttribute('href') || '')) lastAccountTap = Date.now();
  }
  ['pointerdown', 'mousedown', 'touchstart', 'click', 'keydown'].forEach((t) => addEventListener(t, onTap, true));
  addEventListener('mouseover', onHover, { capture: true, passive: true });
  const youJustOpenedIt = () => Date.now() - lastTap < 900 || Date.now() - lastAccountTap < 3000;
  let chatAllowed = false;

  // =====================================================================
  // The common cookie-banner services, by name
  // =====================================================================
  const KNOWN_BANNERS = [
    '#onetrust-consent-sdk', '#onetrust-banner-sdk', '.onetrust-pc-dark-filter',  // OneTrust
    '#CybotCookiebotDialog', '#CybotCookiebotDialogBodyUnderlay',                 // Cookiebot
    '.qc-cmp2-container', '#qc-cmp2-container', '.qc-cmp-cleanslate',            // Quantcast
    '#truste-consent-track', '.truste_box_overlay', '.truste_overlay', '#consent_blackbar', // TrustArc
    '#didomi-host', '.didomi-popup-backdrop',                                     // Didomi
    '#usercentrics-root', '#usercentrics-cmp-ui',                                 // Usercentrics
    '[id^="sp_message_container"]', '.sp_veil',                                   // Sourcepoint
    '.osano-cm-window', '.osano-cm-dialog',                                       // Osano
    '.cky-consent-container', '.cky-overlay', '.cky-modal',                       // CookieYes
    '.cmplz-cookiebanner', '#cmplz-cookiebanner-container',                       // Complianz
    '#termly-code-snippet-support', '.termly-styles-root',                        // Termly
    '#iubenda-cs-banner', '.iubenda-cs-overlay',                                  // iubenda
    '.klaro .cookie-notice', '.klaro .cookie-modal',                              // Klaro
    '.fc-consent-root', '.fc-dialog-overlay',                                     // Google consent
    '#cookie-notice', '#cookie-law-info-bar', '.cli-modal-backdrop',              // WordPress plugins
    '#BorlabsCookieBox', '#axeptio_overlay', '#cmpbox', '#cmpbox2',               // Borlabs, Axeptio, consentmanager
    '#hs-eu-cookie-confirmation', '.evidon-banner', '#_evidon_banner',            // HubSpot, Evidon
    '#gdpr-cookie-message', '.cc-window', '.cc-banner', '.cookieconsent',         // cookieconsent library
  ];
  const KNOWN_REJECT = [
    '#onetrust-reject-all-handler', '.ot-pc-refuse-all-handler',
    '#CybotCookiebotDialogBodyButtonDecline', '#CybotCookiebotDialogBodyLevelButtonLevelOptinDeclineAll',
    '#didomi-notice-disagree-button', '.didomi-continue-without-agreeing',
    '[data-testid="uc-deny-all-button"]',
    '.osano-cm-denyAll', '.osano-cm-button--type_denyAll',
    '.cky-btn-reject', '.cmplz-deny', '.cmplz-btn.cmplz-deny',
    '.iubenda-cs-reject-btn', '#truste-consent-required', '.fc-cta-do-not-consent',
    '#cookie_action_close_header_reject', '.cn-decline', '#cn-refuse-cookie',
    '#hs-eu-decline-button', '.axeptio_btn_dismiss', '.cmpboxbtnno', '.cc-deny',
    'button.sp_choice_type_13', 'button[title="Reject All" i]', 'button[title="Reject all" i]',
  ];
  const KNOWN_ACCEPT = [
    '#onetrust-accept-btn-handler', '#CybotCookiebotDialogBodyLevelButtonLevelOptinAllowAll',
    '#CybotCookiebotDialogBodyButtonAccept', '#didomi-notice-agree-button', '[data-testid="uc-accept-all-button"]',
    '.osano-cm-acceptAll', '.cky-btn-accept', '.cmplz-accept', '.iubenda-cs-accept-btn', '.fc-cta-consent',
    '#cookie_action_close_header', '#cn-accept-cookie', '#hs-eu-confirmation-button', '.cmpboxbtnyes', '.cc-allow',
    'button.sp_choice_type_11', 'button[title="Accept All" i]', 'button[title="Accept all" i]',
  ];

  // =====================================================================
  // Chat services, by name (only the floating widget, never a whole page)
  // =====================================================================
  const KNOWN_CHAT = [
    '#intercom-container', '#intercom-frame', '.intercom-lightweight-app', '.intercom-launcher',
    'iframe[name="intercom-launcher-frame"]', '#intercom-positioner-tree',                 // Intercom
    '#drift-widget', '#drift-widget-container', '#drift-frame-controller', '#drift-frame-chat', // Drift
    'iframe#launcher[data-product="web_widget"]', 'iframe#webWidget',
    'iframe[title="Button to launch messaging window"]', 'iframe[title="Messaging window"]',
    'iframe[title*="unread messages" i]', 'iframe[title="Close message"]', 'iframe[title="Message from company"]', // Zendesk
    '#hubspot-messages-iframe-container',                                                   // HubSpot
    '.crisp-client', '#crisp-chatbox',                                                      // Crisp
    'iframe[title="chat widget"]', '.tawk-min-container', '#tawkchat-container',            // Tawk
    '#tidio-chat', '#tidio-chat-iframe',                                                    // Tidio
    '#chat-widget-container', '#livechat-compact-container', '#livechat-full',              // LiveChat
    '#olark-wrapper', '#olark-box-container', '.olark-launch-button',                       // Olark
    '#fc_frame', '#freshworks-container', '#freshworks-frame',                              // Freshchat
    '.fb_customer_chat_bounce_in_v2', '.fb-customerchat', '.fb_dialog',
    'iframe[data-testid="bubble_iframe"]', 'iframe[data-testid="dialog_iframe"]',           // Facebook Messenger plugin
    '#gorgias-chat-container',                                                              // Gorgias
    '#beacon-container', '.BeaconFabButtonFrame',                                           // Help Scout
    '#front-chat-container', '#front-chat-iframe',                                          // Front
    '.woot-widget-holder', '.woot--bubble-holder',                                          // Chatwoot
    '#smartsupp-widget-container',                                                          // Smartsupp
    'jdiv', '#jivo-iframe-container',                                                       // JivoChat
    '#kustomer-ui-sdk-iframe',                                                              // Kustomer
    '.embeddedServiceHelpButton', '.embeddedServiceSidebar', '#embedded-messaging',         // Salesforce
    '#gladlyChat_container',                                                                // Gladly
    '[id^="userlike"]',                                                                     // Userlike
    '.zsiq_floatmain', '#zsiq_float', '#siqiframe', '.zls-sptwndw',                          // Zoho SalesIQ
    '#purechat-container', '#reamaze-widget', '#chatra', '#chatra-wrapper',                 // Pure Chat, Re:amaze, Chatra
    '#ada-button-frame', '#ada-chat-frame', '#q-messenger-frame', '#bp-web-widget',         // Ada, Qualified, Botpress
    '#Microsoft_Omnichannel_LCWidget_Chatbutton',                                           // Microsoft
    '.wa__btn_popup', '.wa__popup_chat_box', '.joinchat', '.ht-ctc', '#wa-widget-send-button', // WhatsApp buttons
  ];

  // Messaging is the point of these sites: their chat stays
  const CHAT_SKIP = /(^|\.)(x\.com|twitter\.com|facebook\.com|messenger\.com|instagram\.com|linkedin\.com|reddit\.com|discord\.com|slack\.com|whatsapp\.com|telegram\.org|teams\.microsoft\.com|teams\.live\.com|outlook\.(live|office|office365)\.com|mail\.google\.com|chat\.google\.com|claude\.ai|chatgpt\.com|openai\.com|github\.com|youtube\.com|tiktok\.com|powerbi\.com|fabric\.microsoft\.com|twitch\.tv|zendesk\.com|intercom\.com|crisp\.chat|tawk\.to|drift\.com)$/i;
  const CHAT_ON = CHAT && IS_TOP && !CHAT_SKIP.test(HOST);

  // =====================================================================
  // Styles (in place before the page draws)
  // =====================================================================
  const rules = [
    '[data-begone] { display: none !important; }',
    '[data-begone-scroll] { overflow-y: auto !important; touch-action: auto !important; }',
    '[data-begone-unfix] { position: static !important; top: auto !important; }',
    '[data-begone-unblur] { filter: none !important; }',
    '[data-begone-tap] { pointer-events: auto !important; user-select: auto !important; -webkit-user-select: auto !important; }',
  ];
  if (COOKIES_ON) {
    rules.push(KNOWN_BANNERS.join(', ') + ' { display: none !important; }');
    // Pages freeze scrolling while a cookie banner is open; undo that
    rules.push('html.begone-unlock, html.begone-unlock body { overflow: auto !important; position: static !important; height: auto !important; }');
  }
  if (WALLS_ON) rules.push('.fc-ab-root { display: none !important; }'); // Google's ad-block message
  if (LOGIN_NAGS && IS_TOP) {
    // Google's "Sign in with Google" corner pop-up (One Tap)
    rules.push('#credential_picker_container, #credential_picker_iframe, iframe[src*="accounts.google.com/gsi/iframe"] { display: none !important; }');
  }
  // One rule each, so a selector one browser doesn't know can't undo the rest
  if (CHAT_ON) for (const s of KNOWN_CHAT) rules.push('html:not(.begone-chat-ok) ' + s + ' { display: none !important; }');

  const style = document.createElement('style');
  style.setAttribute('data-begone-ui', '');
  style.textContent = rules.join('\n');
  function placeStyle() {
    const parent = document.head || document.documentElement;
    if (parent && style.parentNode !== parent) parent.appendChild(style);
  }
  placeStyle();

  // =====================================================================
  // Clean-up after a wall or nag: backdrop, scrolling, blur, taps
  // =====================================================================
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
    const topmost = new Set();
    for (const x of [vw() / 2, vw() * 0.1, vw() * 0.9]) {
      const stack = document.elementsFromPoint(x, vh() / 2).filter((e) => !e.closest('[data-begone-ui]'));
      if (stack[0]) { candidates.push(stack[0]); topmost.add(stack[0]); }
    }
    for (const el of document.querySelectorAll('body > *')) candidates.push(el);
    for (const el of candidates) {
      if (seen.has(el) || isPage(el) || isMine(el)) continue;
      seen.add(el);
      const cs = getComputedStyle(el);
      if (cs.position !== 'fixed' && cs.position !== 'absolute') continue;
      const r = el.getBoundingClientRect();
      if (r.width < vw() * 0.85 || r.height < vh() * 0.85) continue;
      if (norm(el.textContent).length > 40) continue;
      if (el.querySelector('video, img, iframe, canvas, svg, input, button, a[href]')) continue;
      if (!hasPaint(cs) || parseFloat(cs.opacity) === 0) continue;
      if (!topmost.has(el) && zIndex(cs) < 100) continue; // not a fixed background picture
      hide(el, 'backdrop');
    }
  }

  let savedY = null;
  function unlockPage(quick) {
    for (const el of [document.documentElement, document.body]) {
      if (!el) continue;
      const cs = getComputedStyle(el);
      if (/hidden|clip/.test(cs.overflowY) && !el.hasAttribute('data-begone-scroll')) {
        el.setAttribute('data-begone-scroll', ''); note('scrolling on', el);
      }
      if (cs.position === 'fixed' && !el.hasAttribute('data-begone-unfix')) {
        // Pages freeze by pinning the body and shifting it up; go back to that spot
        const top = parseInt(cs.top, 10);
        if (!isNaN(top) && top < 0) savedY = -top;
        el.setAttribute('data-begone-unfix', ''); note('unpinned', el);
        if (savedY) window.scrollTo(0, savedY);
      }
      if ((cs.pointerEvents === 'none' || cs.userSelect === 'none' || cs.webkitUserSelect === 'none') && !el.hasAttribute('data-begone-tap')) {
        el.setAttribute('data-begone-tap', ''); note('taps on', el);
      }
    }
    if (document.body && !quick) {
      for (const el of document.querySelectorAll('body > [inert], body > * > [inert]')) {
        if (!isMine(el)) { el.removeAttribute('inert'); note('inert removed', el); }
      }
      // Big page sections made untappable while the wall was up
      for (const el of document.querySelectorAll('body > *, body > * > *')) {
        if (isMine(el) || el.hasAttribute('data-begone-tap')) continue;
        if (getComputedStyle(el).pointerEvents === 'none' && el.getBoundingClientRect().height > vh() * 0.5 && norm(el.textContent).length > 200) {
          el.setAttribute('data-begone-tap', ''); note('taps on', el);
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
      if (el.hasAttribute('data-begone-unblur') || el.hasAttribute('data-begone')) continue;
      const f = getComputedStyle(el).filter;
      if (f && f.includes('blur')) { el.setAttribute('data-begone-unblur', ''); note('unblurred', el); }
    }
  }

  let overlaySeen = false; // a wall or nag was removed on this page
  let cleanupTimers = [];
  function cleanup() { removeBackdrops(); unlockPage(); unblur(); }
  function startCleanup() {
    overlaySeen = true;
    cleanup();
    // Sites often freeze or blur the page a moment after the pop-up appears
    cleanupTimers.forEach(clearTimeout);
    cleanupTimers = [300, 1000, 2500, 5000].map((ms) => setTimeout(cleanup, ms));
  }

  // =====================================================================
  // Overlay finding, shared by walls and log-in nags
  // =====================================================================
  const MAX_TEXT = 2500; // walls and nags are short; more text is page content

  // Text including open shadow roots (some pop-ups draw inside one)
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

  // The outermost box around `el` that is pinned over the page and still short
  function overlayRoot(el, maxText) {
    let root = null;
    for (let n = el; n && !isPage(n); n = parentOf(n)) {
      if (n.nodeType !== 1) continue;
      const cs = getComputedStyle(n);
      const onTop = cs.position === 'fixed' ||
        (n.tagName === 'DIALOG' && n.open) ||
        ((cs.position === 'absolute' || cs.position === 'sticky') && zIndex(cs) >= 100);
      if (!onTop) continue;
      if (deepText(n).length > (maxText || MAX_TEXT)) break;
      root = n;
    }
    return root;
  }

  // Big enough to cover the page (a pinned header or a thin bar is not)
  function wallish(root) {
    if (root.tagName === 'DIALOG' || root.getAttribute('aria-modal') === 'true' || root.getAttribute('role') === 'dialog') return true;
    const r = root.getBoundingClientRect();
    return r.width >= vw() * 0.4 && r.height >= vh() * 0.15;
  }

  function closeDialogsIn(root) {
    const dialogs = root.tagName === 'DIALOG' ? [root] : Array.from(root.querySelectorAll('dialog[open]'));
    for (const d of dialogs) { try { d.close(); } catch (e) {} }
  }

  // =====================================================================
  // A watcher for pop-ups that are found by their wording (walls, nags)
  // =====================================================================
  //   test(text)  full wording check;   hint: cheap first look
  //   accept(root, box) the pinned box qualifies;   onFound(root, box)
  function wordWatcher(o) {
    const suspects = new Set(); // wording not (yet) pinned over the page
    function settle(box) {
      if (!box.isConnected || isMine(box)) { suspects.delete(box); return; }
      const root = overlayRoot(box, o.maxText);
      if (root && o.accept(root, box)) { suspects.delete(box); o.onFound(root, box); }
      else if (suspects.size < 60) suspects.add(box);
    }
    function checkElement(el) {
      if (!el || el.nodeType !== 1 || isMine(el)) return;
      if (o.skipLinks && el.closest('a[href]')) return;
      // Climb to the smallest box that holds a whole phrase (phrases can span tags)
      let box = el;
      let text = norm(box.textContent);
      while (!o.test(o.skipLinks ? wordsNoLinks(box, text) : text)) {
        const up = parentOf(box);
        if (!up || isPage(up)) return;
        box = up;
        text = norm(box.textContent);
        if (text.length > o.maxText) return;
      }
      if (text.length > o.maxText) return;
      settle(box);
    }
    function scanNode(node) {
      if (node.nodeType === 3) {
        if (o.hint.test(node.data) && node.parentElement) checkElement(node.parentElement);
        return;
      }
      if (node.nodeType !== 1 || node.hasAttribute('data-begone-ui')) return;
      if (node.shadowRoot) {
        const st = deepText(node);
        if (st.length <= o.maxText && o.test(o.skipLinks ? wordsNoLinks(node, st) : st)) { settle(node); return; }
      }
      const t = node.textContent || '';
      if (!o.hint.test(t)) return;
      if (t.length <= o.maxText) {
        const w = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
        for (let n = w.nextNode(); n; n = w.nextNode()) {
          if (o.hint.test(n.data)) { checkElement(n.parentElement); if (isMine(node)) return; }
        }
      } else {
        // Big chunk (page content): only short text pieces with the hint
        const w = document.createTreeWalker(node, NodeFilter.SHOW_TEXT, {
          acceptNode: (n) => (n.data.length < 600 && o.hint.test(n.data)) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP,
        });
        let count = 0;
        for (let n = w.nextNode(); n && count < 40; n = w.nextNode(), count++) checkElement(n.parentElement);
      }
    }
    function recheck() { for (const s of [...suspects]) settle(s); }
    return { scanNode, recheck, hasSuspects: () => suspects.size > 0 };
  }

  const watchers = [];

  // =====================================================================
  // 1. Cookie banners
  // =====================================================================
  if (COOKIES_ON) (function cookies() {
    const REJECT_WORDS = /^(reject|reject all|reject all cookies|reject cookies|reject non-essential( cookies)?|decline|decline all|decline cookies|deny|deny all|refuse|refuse all|disagree|i disagree|do not accept|don't accept|don’t accept|no,? thanks|no thanks|necessary only|necessary cookies only|only necessary|only necessary cookies|essential only|essential cookies only|only essential|only essential cookies|use necessary cookies only|allow necessary only|accept necessary|accept only necessary|accept only essential( cookies)?|continue without accepting|continue without agreeing|manage choices then reject)$/i;
    const ACCEPT_WORDS = /^(accept|accept all|accept all cookies|accept cookies|allow all|allow all cookies|allow cookies|agree|i agree|agree and close|agree & close|ok|okay|got it|i understand|i accept|yes,? i('m| am) happy|continue)$/i;
    const COOKIE_TEXT = /cookie|cookies|consent|gdpr|ccpa|tracking technologies|your privacy choices|privacy preferences|we value your privacy|personal data|partners process/i;

    const FREEZE_CLASSES = ['didomi-popup-open', 'sp-message-open', 'qc-cmp-ui-showing', 'cky-modal-open',
      'cmplz-modal-open', 'onetrust-pc-open', 'ot-overflow-hidden', 'cookie-modal-open', 'no-scroll', 'noscroll',
      'overflow-hidden', 'modal-open', 'cmpbox-open', 'tcf-open', 'fc-consent-open'];

    function unfreeze() {
      const html = document.documentElement, body = document.body;
      html.classList.add('begone-unlock');
      for (const el of [html, body]) {
        if (!el) continue;
        FREEZE_CLASSES.forEach((c) => el.classList.remove(c));
        if (el.style.overflow === 'hidden') el.style.overflow = '';
        if (el.style.position === 'fixed') { el.style.position = ''; el.style.top = ''; }
      }
    }

    const clicked = new WeakSet();
    let lastHandled = 0;
    function clickOnce(btn) {
      if (!btn || clicked.has(btn)) return false;
      clicked.add(btn);
      try { btn.click(); } catch (e) {}
      note('cookie answer "' + labelOf(btn).slice(0, 30) + '"', btn);
      return true;
    }

    // Look inside sealed-off sections too (Usercentrics and others draw there)
    const SEALED_HOSTS = 'body > *, #usercentrics-root, #usercentrics-cmp-ui, [id*="consent" i], [id*="cookie" i], [class*="consent" i], [class*="cookie" i]';
    function queryAllDeep(root, selector) {
      const out = [...root.querySelectorAll(selector)];
      root.querySelectorAll(SEALED_HOSTS).forEach((el) => {
        if (el.shadowRoot) out.push(...el.shadowRoot.querySelectorAll(selector));
      });
      return out;
    }

    function answerKnown() {
      if (ANSWER === 'hide') return false;
      const list = ANSWER === 'accept' ? KNOWN_ACCEPT : KNOWN_REJECT;
      let did = false;
      for (const btn of queryAllDeep(document, list.join(','))) if (clickOnce(btn)) did = true;
      return did;
    }

    function answerButtonIn(banner) {
      if (ANSWER === 'hide') return null;
      const words = ANSWER === 'accept' ? ACCEPT_WORDS : REJECT_WORDS;
      const buttons = [...banner.querySelectorAll('button, a[role="button"], [role="button"], input[type="button"], input[type="submit"], a')];
      return buttons.find((b) => words.test((b.value || textOf(b) || b.getAttribute('aria-label') || '').trim())) || null;
    }

    function isPageContent(el) {
      if (el.matches('html, body, main, article, [role="main"]')) return true;
      if (el.querySelector('main, article, [role="main"]')) return true;
      return textOf(el).length > 2500;
    }

    const CANDIDATES = 'body > *, body > * > *, [role="dialog"], [aria-modal="true"], dialog[open], ' +
      '[id*="cookie" i], [class*="cookie" i], [id*="consent" i], [class*="consent" i], [id*="gdpr" i], [class*="gdpr" i]';

    function isOtherBanner(el) {
      if (isMine(el) || el.closest('footer, nav')) return false;
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden') return false;
      const pinned = cs.position === 'fixed' || cs.position === 'sticky' || el.matches('[role="dialog"], [aria-modal="true"], dialog[open]');
      if (!pinned) return false;
      const r = el.getBoundingClientRect();
      if (r.width < Math.min(260, vw() * 0.4) || r.height < 40) return false;
      const text = textOf(el);
      if (text.length < 20 || text.length > 2500 || !COOKIE_TEXT.test(text)) return false;
      if (!el.querySelector('button, [role="button"], input[type="button"], input[type="submit"], a')) return false;
      return !isPageContent(el);
    }

    const outermost = (list) => list.filter((el) => !list.some((other) => other !== el && other.contains(el)));

    // Banners buried deep in a page under plain names: start from their
    // buttons and climb to the box pinned on screen
    const LOCATE_WORDS = new RegExp(REJECT_WORDS.source.slice(0, -2) + '|accept all|accept all cookies|allow all|allow all cookies|accept cookies|allow cookies)$', 'i');
    const BUTTONS = 'button, [role="button"], input[type="button"], input[type="submit"], a';
    function findByButtons() {
      const found = [];
      for (const btn of document.querySelectorAll(BUTTONS)) {
        const label = (btn.value || textOf(btn) || btn.getAttribute('aria-label') || '').trim();
        if (label.length > 40 || !LOCATE_WORDS.test(label)) continue;
        if (isMine(btn)) continue;
        let el = btn.parentElement;
        for (let i = 0; el && el !== document.body && i < 15; i++, el = el.parentElement) {
          const cs = getComputedStyle(el);
          if (cs.position === 'fixed' || cs.position === 'sticky' || el.matches('[role="dialog"], [aria-modal="true"], dialog[open]')) {
            if (isOtherBanner(el) && !found.includes(el)) found.push(el);
            break;
          }
        }
      }
      return found;
    }

    function findOtherBanners() {
      const list = [...document.querySelectorAll(CANDIDATES)].filter(isOtherBanner);
      findByButtons().forEach((el) => { if (!list.includes(el)) list.push(el); });
      return outermost(list);
    }

    function handleBanner(banner) {
      clickOnce(answerButtonIn(banner));
      hide(banner, 'cookie banner');
      lastHandled = Date.now();
    }

    // Instant check of anything just added, before the screen is redrawn
    function checkAdded(records) {
      if (!document.body) return;
      const added = [];
      for (const rec of records) {
        for (const node of rec.addedNodes) {
          if (node.nodeType !== 1) continue;
          added.push(node);
          if (node.querySelectorAll) node.querySelectorAll('[role="dialog"], [aria-modal="true"], [id*="cookie" i], [class*="cookie" i], [id*="consent" i], [class*="consent" i]').forEach((d) => added.push(d));
        }
      }
      if (!added.length || added.length > 400) return;
      const banners = outermost(added.filter((el) => el.isConnected && isOtherBanner(el)));
      if (banners.length) {
        banners.forEach(handleBanner);
        hideEmptyBackdrops();
        unfreeze();
      }
    }

    function hideEmptyBackdrops() {
      for (const el of document.querySelectorAll('body > div, body > span')) {
        if (el.hasAttribute('data-begone')) continue;
        const cs = getComputedStyle(el);
        if (cs.position !== 'fixed' || cs.display === 'none') continue;
        const r = el.getBoundingClientRect();
        if (r.width < vw() * 0.9 || r.height < vh() * 0.9) continue;
        if (textOf(el).length > 0 || el.querySelector('img, video, iframe, input, button, a')) continue;
        if (cs.backgroundColor === 'rgba(0, 0, 0, 0)' && parseFloat(cs.opacity) > 0.95) continue;
        hide(el, 'cookie backdrop');
      }
    }

    const seenKnown = new WeakSet();
    function sweep() {
      if (!document.body) return;
      let acted = answerKnown();
      for (const el of document.querySelectorAll(KNOWN_BANNERS.join(','))) {
        if (!seenKnown.has(el)) { seenKnown.add(el); acted = true; note('cookie banner (known)', el); }
      }
      for (const banner of findOtherBanners()) { handleBanner(banner); acted = true; }
      if (acted) { lastHandled = Date.now(); hideEmptyBackdrops(); }
      // Unfreeze only in the few seconds after a banner, so the site's own
      // pop-ups (menus, photo viewers) can still lock scrolling later
      if (lastHandled && Date.now() - lastHandled < 4000) unfreeze();
    }

    let queued = false, last = 0;
    function schedule() {
      if (queued) return;
      queued = true;
      const wait = Math.max(0, 250 - (Date.now() - last));
      setTimeout(() => requestAnimationFrame(() => { queued = false; last = Date.now(); sweep(); }), wait);
    }
    const observer = new MutationObserver((records) => {
      try { checkAdded(records); } catch (e) {}
      schedule();
    });
    observer.observe(document.documentElement, { childList: true, subtree: true });
    schedule();
    window.addEventListener('load', schedule);
    setTimeout(() => { observer.disconnect(); setInterval(schedule, 3000); }, 30000);
  })();

  // =====================================================================
  // 2. Ad-blocker walls
  // =====================================================================
  // Something is a wall only if (1) it says one of the fixed phrases below,
  // (2) it sits on top of the page, and (3) it says little.
  let wallWatch = null;
  if (WALLS_ON) {
    const AB = "ad[\\s-]?block(?:er|ing)?s?";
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
    const HINT = /ad[\s-]?block|allow ads|ads (?:are not|aren)|without disabling|whitelist|allowlist/i;

    function hideWall(root, why, known) {
      if (!root || root.hasAttribute('data-begone') || root.hasAttribute('data-begone-ui')) return;
      const r = root.getBoundingClientRect();
      const visible = known || (r.width > 0 && r.height > 0);
      closeDialogsIn(root);
      hide(root, 'ad-blocker wall (' + why + ')');
      if (visible) startCleanup();
    }

    wallWatch = wordWatcher({
      test: (t) => STRONG.test(t), hint: HINT, maxText: MAX_TEXT, skipLinks: true,
      accept: (root) => wallish(root),
      onFound: (root) => hideWall(root, 'wording'),
    });
    watchers.push(wallWatch);

    // Whatever covers the middle of the screen: catches walls drawn inside
    // shadow roots or that got past the checks above
    wallWatch.checkScreen = function () {
      if (!document.body || !document.elementsFromPoint) return;
      const w = vw(), h = vh();
      for (const [x, y] of [[w / 2, h / 2], [w / 2, h * 0.3], [w / 2, h * 0.7]]) {
        const stack = document.elementsFromPoint(x, y).slice(0, 4);
        for (const top of stack) {
          if (isPage(top)) break;
          if (top.closest('[data-begone-ui]')) continue;
          let pinned = null;
          for (let n = top; n && !isPage(n); n = parentOf(n)) {
            if (n.nodeType === 1 && getComputedStyle(n).position === 'fixed') pinned = n;
          }
          if (!pinned || !wallish(pinned)) continue;
          const text = deepText(pinned);
          if (text.length <= MAX_TEXT && STRONG.test(wordsNoLinks(pinned, text))) { hideWall(pinned, 'covering screen'); return; }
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
      const fc = document.querySelector('.fc-ab-root:not([data-begone])');
      if (fc) hideWall(fc, 'Google ad-block message', true);
    };

    // Walls inside a frame (some vendors draw the message in an iframe)
    const MSG = 'begone:frame-wall';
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
        if (!IS_TOP && overlayRoot(f)) { try { parent.postMessage(MSG, '*'); } catch (err) {} }
      }
    });
  }

  // =====================================================================
  // 3. Log-in and sign-up nags
  // =====================================================================
  // A box pinned over the page that asks you to log in or make an account
  // ("For full access to all of our resources, log into your account",
  // "Create your account", "Continue with Google"), that you didn't open,
  // on a page that isn't itself a sign-in or account page.
  const ACCOUNT_PAGE = /(^|[\/._-])(log-?in|sign-?in|sign-?on|sign-?up|signin|signup|register|registration|auth|oauth|sso|account|accounts|session|password|reset|verify|join|checkout|cart|my-?account|profile|settings)([\/._?#-]|$)/i;
  const onAccountPage = () => ACCOUNT_PAGE.test(location.pathname) || /^(login|accounts?|auth|signin|sso|id|secure)\./i.test(location.hostname);
  if (LOGIN_NAGS && IS_TOP && !onAccountPage()) {
    const LOGIN = "(?:log ?in|sign ?in|log ?on|sign ?on)";
    const SIGNUP = "(?:sign ?up|register|create (?:a |an |your )?(?:free )?account|join(?: now| free| for free| us)?)";
    const GOALS = "(?:continue|keep (?:reading|going|watching)|read|view|see|get|access|unlock|save|enjoy|use|download|comment|like|follow|watch|start|gain|receive|track|create|post|vote)";
    const NAG = new RegExp([
      "for (?:full|unlimited|complete|free) access",
      "(?:get|gain|unlock) (?:full|unlimited|complete|free) access",
      LOGIN + " (?:in)?to (?:your|an|my) (?:free )?account",
      LOGIN + " (?:or|\\/) " + SIGNUP,
      LOGIN + " (?:now )?(?:to|for) " + GOALS,
      SIGNUP + " (?:now |today |free |for free )?(?:to|for) " + GOALS,
      "create (?:a |an |your )(?:free )?account",
      "(?:don['’]?t|do not) have an account",
      "already have an account",
      "(?:new here|not a member)\\??\\s*(?:" + SIGNUP + "|create)",
      "continue with (?:google|apple|facebook|microsoft|email|github|x)\\b",
      "(?:sign|log) ?in with (?:google|apple|facebook|microsoft)",
      "(?:members|subscribers|registered users) (?:can|get) (?:see|read|view|access|unlock)",
    ].join('|'), 'i');
    const NAG_HINT = /log ?in|sign ?in|log ?on|sign ?up|register|account|access|continue with|join/i;
    // Not nags: security checks and "you were signed out" messages
    const NOT_NAG = /session (?:has )?(?:expired|timed out)|you(?:['’]ve| have) been (?:signed|logged) out|re-?authenticate|verify (?:it['’]?s|that it['’]?s|you are) (?:you|human)|two-factor|2fa|captcha|are you (?:a )?human|age verification|confirm your age|security check|cloudflare/i;

    const userOpened = new WeakSet();
    function isNag(root, box) {
      if (userOpened.has(root)) return false;
      const cs = getComputedStyle(root);
      if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) < 0.05) return false;
      const r = root.getBoundingClientRect();
      if (r.width < 200 || r.height < 80) return false;
      // Real menus and navigation: never
      if (root.matches('nav, header, [role="menu"], [role="menubar"], [role="navigation"], [role="listbox"]') ||
          root.querySelector('nav, [role="navigation"], [role="menu"], [role="menubar"]')) return false;
      if (root.querySelectorAll('a[href]').length >= 8) return false;
      const text = deepText(root);
      if (text.length > 1500 || NOT_NAG.test(text)) return false;
      // You're typing in it, or you just opened it
      if (document.activeElement && root.contains(document.activeElement) && document.activeElement.matches('input, textarea, select')) { userOpened.add(root); return false; }
      if (youJustOpenedIt()) { userOpened.add(root); note('left alone (you opened it)', root); return false; }
      return true;
    }

    const nagWatch = wordWatcher({
      test: (t) => NAG.test(t), hint: NAG_HINT, maxText: 1500, skipLinks: false,
      accept: isNag,
      onFound: (root) => {
        if (isMine(root)) return;
        closeDialogsIn(root);
        hide(root, 'log-in nag');
        startCleanup();
      },
    });
    watchers.push(nagWatch);
  }

  // =====================================================================
  // 4. Chat bubbles
  // =====================================================================
  // Known services are hidden by the style rules above. Others: a small box
  // pinned in a bottom corner that is named like a chat ("chat", "messenger",
  // a chat service's name) or says "Chat with us", "Messages", "Hi there!
  // How can we help?" and so on.
  let chatSweep = () => {};
  let chatCheckAdded = () => {};
  if (CHAT_ON) {
    const CHAT_ID = /chat|messenger|intercom|drift|zendesk|zopim|hubspot-messages|crisp|tawk|tidio|olark|freshchat|freshworks|gorgias|beacon|woot|smartsupp|jivo|kustomer|zsiq|salesiq|purechat|chatra|userlike|helpscout|webchat|live-?agent|livehelp|support-?widget|help-?widget|contact-?widget|whatsapp|joinchat|launcher/i;
    const CHAT_TEXT = /^(?:open |start (?:a )?)?(?:chat|live chat|chat with us|chat now|let['’]?s chat|chat with an? (?:agent|expert|human)|message us|send us a message|messages?|need help\??|questions\??|got questions\??|have a question\??|any questions\??|ask (?:us|a question|us anything)|talk to (?:us|sales|an expert|a human)|support|help|contact us|we['’]?re (?:online|here to help)!?|leave a message)[!.?]*$/i;
    const GREETING = /\b(?:hi|hey|hello|welcome)\b(?: there)?[^.]{0,40}[!.,👋]|how can (?:we|i) help|need (?:any )?help|can (?:we|i) help|questions\? (?:we|i)/i;
    const COOKIE_WORDS = /cookie|consent|privacy/i;

    function signature(el) {
      const parts = [];
      const add = (n) => {
        parts.push(n.tagName, n.id, typeof n.className === 'string' ? n.className : '',
          n.getAttribute('aria-label'), n.getAttribute('title'), n.getAttribute('name'), n.getAttribute('data-testid'));
        if (n.tagName === 'IFRAME') parts.push(n.getAttribute('src') || '');
      };
      add(el);
      let i = 0;
      for (const d of el.querySelectorAll('*')) { if (i++ > 40) break; add(d); }
      if (el.shadowRoot) for (const d of el.shadowRoot.querySelectorAll('*')) { if (i++ > 80) break; add(d); }
      return parts.filter(Boolean).join(' ');
    }

    // In a bottom corner, small, and pinned
    function cornerBox(el) {
      let box = null;
      for (let n = el, i = 0; n && !isPage(n) && i < 6; n = parentOf(n), i++) {
        if (n.nodeType === 1 && getComputedStyle(n).position === 'fixed') { box = n; break; }
      }
      if (!box) return null;
      const r = box.getBoundingClientRect();
      if (r.width < 16 || r.height < 16 || r.width > Math.min(460, vw() * 0.92) || r.height > Math.min(760, vh() * 0.95)) return null;
      if (r.bottom < vh() - 220 || r.top < vh() * 0.15) return null;
      if (vw() - r.right > 160 && r.left > 160) return null;
      return box;
    }

    function isChat(box) {
      if (chatAllowed || isMine(box)) return false;
      const cs = getComputedStyle(box);
      if (cs.display === 'none' || cs.visibility === 'hidden') return false;
      if (box.querySelector('input[type="password"], video, audio')) return false;
      const text = textOf(box);
      if (text.length > 400 || COOKIE_WORDS.test(text)) return false;
      if (CHAT_ID.test(signature(box))) return true;
      const t = text.replace(/[^\p{L}\p{N}!?.,'’ ]/gu, '').trim();
      // (an icon drawn as a letter or two may come first)
      if (t && t.length <= 40 && (CHAT_TEXT.test(t) || CHAT_TEXT.test(t.replace(/^\S{1,2}\s+/, '')))) return true;
      return t.length <= 300 && GREETING.test(text) && !!box.querySelector('button, [role="button"], a, iframe, img, svg');
    }

    function consider(el) {
      const box = cornerBox(el);
      if (box && isChat(box)) hide(box, 'chat bubble');
    }

    chatSweep = function () {
      if (!document.body || chatAllowed) return;
      for (const el of document.querySelectorAll('body > *, body > * > *, iframe, [id*="chat" i], [class*="chat" i], ' +
        '[aria-label*="chat" i], [class*="launcher" i], [class*="messenger" i], [id*="messenger" i]')) consider(el);
      // Whatever sits in the bottom corners of the screen
      if (document.elementsFromPoint) {
        const w = vw(), h = vh();
        for (const [x, y] of [[w - 40, h - 40], [w - 90, h - 30], [w - 30, h - 90], [w - 150, h - 30], [40, h - 40], [90, h - 30]]) {
          for (const el of document.elementsFromPoint(x, y).slice(0, 3)) if (!isPage(el)) consider(el);
        }
      }
      // Corner boxes drawn inside sealed sections (custom chat elements)
      for (const host of document.querySelectorAll('body > *')) {
        if (!host.shadowRoot) continue;
        for (const el of host.shadowRoot.querySelectorAll(':host > *, *')) {
          const cs = getComputedStyle(el);
          if (cs.position !== 'fixed') continue;
          const box = cornerBox(el);
          if (box && isChat(box)) { hide(box, 'chat bubble'); break; }
        }
      }
      if (debugOn) for (const s of KNOWN_CHAT) for (const el of document.querySelectorAll(s)) {
        if (!el.hasAttribute('data-begone-noted')) { el.setAttribute('data-begone-noted', ''); note('chat (known)', el); }
      }
    };
    chatCheckAdded = function (node) {
      if (chatAllowed || node.nodeType !== 1 || !node.isConnected) return;
      if (node.tagName === 'IFRAME' || getComputedStyle(node).position === 'fixed') { consider(node); return; }
      for (const f of node.querySelectorAll('iframe')) consider(f);
    };
  }

  // =====================================================================
  // Watching the page
  // =====================================================================
  const observer = new MutationObserver((records) => {
    placeStyle();
    for (const rec of records) {
      if (rec.type === 'attributes') continue; // only a cue to look at suspects again
      if (rec.type === 'characterData') {
        for (const w of watchers) w.scanNode(rec.target);
        continue;
      }
      for (const n of rec.addedNodes) {
        if (n.nodeType === 1 && n.hasAttribute('data-begone-ui')) continue;
        for (const w of watchers) w.scanNode(n);
        try { chatCheckAdded(n); } catch (e) {}
      }
    }
    for (const w of watchers) if (w.hasSuspects()) w.recheck();
    // Re-freezing or re-blurring right away gets undone before it shows
    if (overlaySeen) unlockPage(true);
  });
  observer.observe(document, { childList: true, subtree: true, characterData: true,
    attributes: true, attributeFilter: ['open', 'class', 'style', 'hidden', 'aria-hidden'] });

  const started = Date.now();
  let lastChat = 0;
  function tick() {
    if (document.hidden) return;
    for (const w of watchers) if (w.hasSuspects()) w.recheck();
    if (wallWatch && IS_TOP) wallWatch.checkScreen();
    // Chat widgets often appear a while after load; check less often later
    const every = Date.now() - started < 30000 ? 500 : 3000;
    if (Date.now() - lastChat >= every) { lastChat = Date.now(); try { chatSweep(); } catch (e) {} }
    if (overlaySeen) unlockPage();
  }
  setInterval(tick, 500);
  document.addEventListener('DOMContentLoaded', () => {
    if (document.body) for (const w of watchers) w.scanNode(document.body);
    tick();
  });
  window.addEventListener('load', tick);
})();
