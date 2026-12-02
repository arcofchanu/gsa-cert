// Injected into the page on demand. Finds the certificate, runs the manual picker,
// shows toasts, and reports the certificate's on-screen position for the screenshot.
(() => {
  const VERSION = chrome.runtime.getManifest().version;
  if (window.__gsaCertPdf && window.__gsaCertPdf.version === VERSION) return;
  try { window.__gsaCertPdf?.removeUI?.(); } catch { /* old copy from before an update */ }

  const UI_ATTR = 'data-gsa-cert-pdf-ui';
  const TMP_ATTR = 'data-gsa-cert-pdf-tmp';
  const MODAL_SELECTOR = [
    'dialog[open]', '[role="dialog"]', '[role="alertdialog"]', '[aria-modal="true"]',
    '.modal.show', '.modal.in', '.modal.open', '.modal.active', '.modal.is-active', '.modal-dialog',
    '.ReactModal__Content', '.MuiDialog-root', '.MuiModal-root', '.ant-modal-wrap', '.el-dialog',
    '.v-dialog', '.swal2-popup', '.fancybox__container', '.fancybox-container', '.lightbox',
    '.chakra-modal__content', '.mantine-Modal-content', '.popup.show', '.popup.active',
  ].join(',');
  const CERT_WORDS = /certif|awarded|completion|achievement|participation|appreciation|recogni[sz]/i;

  const state = { target: null, picker: null, toastHost: null, toastTimer: 0, detailsClone: null };

  // ---------- geometry helpers ----------
  const vpW = () => window.innerWidth;
  const vpH = () => window.innerHeight;
  const area = (r) => Math.max(0, r.width) * Math.max(0, r.height);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const frame = () => Promise.race([new Promise((r) => requestAnimationFrame(() => r())), sleep(100)]);

  function visibleRect(r) {
    const left = Math.max(r.left, 0);
    const top = Math.max(r.top, 0);
    const right = Math.min(r.right, vpW());
    const bottom = Math.min(r.bottom, vpH());
    return { left, top, right, bottom, width: Math.max(0, right - left), height: Math.max(0, bottom - top) };
  }

  function isShown(el) {
    const r = el.getBoundingClientRect();
    if (r.width < 4 || r.height < 4) return false;
    if (typeof el.checkVisibility === 'function' &&
        !el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
    return area(visibleRect(r)) > 0;
  }

  // Rect of what's actually drawn: for <img> with object-fit: contain, skip the letterbox.
  function contentRect(el) {
    const r = el.getBoundingClientRect();
    if (el.tagName === 'IMG' && el.naturalWidth && el.naturalHeight) {
      const fit = getComputedStyle(el).objectFit;
      if (fit === 'contain' || fit === 'scale-down') {
        let s = Math.min(r.width / el.naturalWidth, r.height / el.naturalHeight);
        if (fit === 'scale-down') s = Math.min(s, 1);
        const w = el.naturalWidth * s;
        const h = el.naturalHeight * s;
        const left = r.left + (r.width - w) / 2;
        const top = r.top + (r.height - h) / 2;
        return { left, top, width: w, height: h, right: left + w, bottom: top + h };
      }
    }
    return r;
  }

  // Is `hit` (what the user sees at a point) part of the same thing as `el`?
  function related(el, hit) {
    if (!hit) return false;
    if (hit === el || el.contains(hit) || hit.contains(el)) return true;
    let lca = hit.parentElement;
    while (lca && !lca.contains(el)) lca = lca.parentElement;
    if (!lca || lca === document.body || lca === document.documentElement) return false;
    // e.g. a name printed on top of a certificate background image: shares a tight wrapper
    return area(lca.getBoundingClientRect()) <= area(el.getBoundingClientRect()) * 2.5;
  }

  // Not hidden behind an overlay?
  function onTop(el) {
    const v = visibleRect(el.getBoundingClientRect());
    if (!v.width || !v.height) return false;
    const pts = [[0.5, 0.5], [0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]];
    let ok = 0;
    for (const [fx, fy] of pts) {
      if (related(el, document.elementFromPoint(v.left + v.width * fx, v.top + v.height * fy))) ok++;
    }
    return ok >= 3;
  }

  function topAtCenter(el) {
    const v = visibleRect(el.getBoundingClientRect());
    const hit = document.elementFromPoint(v.left + v.width / 2, v.top + v.height / 2);
    return !!hit && (hit === el || el.contains(hit));
  }

  function describe(el) {
    const r = el.getBoundingClientRect();
    const names = { IMG: 'image', CANVAS: 'canvas', svg: 'drawing', IFRAME: 'frame', EMBED: 'embedded file', OBJECT: 'embedded file' };
    return `${names[el.tagName] || 'box'} ${Math.round(r.width)}×${Math.round(r.height)}`;
  }

  // ---------- detection ----------
  function findModals() {
    const VA = vpW() * vpH();
    const set = new Set();
    for (const el of document.querySelectorAll(MODAL_SELECTOR)) if (isShown(el)) set.add(el);
    // Generic: outermost position:fixed ancestor of whatever is at the centre of the screen.
    let fixedRoot = null;
    for (let n = document.elementFromPoint(vpW() / 2, vpH() / 2);
      n && n !== document.body && n !== document.documentElement; n = n.parentElement) {
      if (getComputedStyle(n).position === 'fixed') fixedRoot = n;
    }
    if (fixedRoot) set.add(fixedRoot);
    return [...set].filter((el) => area(visibleRect(el.getBoundingClientRect())) >= VA * 0.08 && topAtCenter(el));
  }

  // The visible box of a modal (not its full-screen backdrop).
  function modalPanel(modal) {
    const VA = vpW() * vpH();
    const v = visibleRect(modal.getBoundingClientRect());
    const start = document.elementFromPoint(v.left + v.width / 2, v.top + v.height / 2);
    if (!start || !modal.contains(start)) return modal;
    let best = null;
    for (let n = start; n; n = n.parentElement) {
      const a = area(visibleRect(n.getBoundingClientRect()));
      if (a > VA * 0.92) break;
      if (a >= 200 * 150) best = n;
      if (n === modal) break;
    }
    return best || modal;
  }

  function colorAlpha(c) {
    if (!c || c === 'transparent') return 0;
    const m = c.match(/rgba?\(([^)]+)\)/);
    if (!m) return 1;
    const parts = m[1].split(/[\s,/]+/).filter(Boolean);
    return parts.length > 3 ? parseFloat(parts[3]) : 1;
  }

  function effectiveBg(el) {
    for (let n = el; n && n.nodeType === 1; n = n.parentElement) {
      const c = getComputedStyle(n).backgroundColor;
      if (colorAlpha(c) > 0.5) return c;
    }
    return 'rgb(255, 255, 255)';
  }

  function looksLikeCard(n) {
    const cs = getComputedStyle(n);
    const sides = ['Top', 'Right', 'Bottom', 'Left']
      .filter((s) => parseFloat(cs[`border${s}Width`]) > 0 && cs[`border${s}Style`] !== 'none').length;
    return sides >= 3 ||
      (parseFloat(cs.outlineWidth) > 0 && cs.outlineStyle !== 'none') ||
      (cs.backgroundImage && cs.backgroundImage !== 'none') ||
      (cs.boxShadow && cs.boxShadow !== 'none') ||
      (colorAlpha(cs.backgroundColor) > 0 && n.parentElement &&
        cs.backgroundColor !== effectiveBg(n.parentElement));
  }

  // Nearest bordered/backgrounded box around `el` that is clearly bigger than it (but still
  // inside the popup panel, never the panel itself).
  function enclosingCard(el, panel) {
    const elArea = area(el.getBoundingClientRect());
    for (let n = el.parentElement; n && n !== panel && n !== document.body; n = n.parentElement) {
      if (panel && !panel.contains(n)) break;
      const a = area(n.getBoundingClientRect());
      if (!panel && a > vpW() * vpH() * 0.7) break;
      if (elArea < a * 0.6 && looksLikeCard(n)) return n;
    }
    return null;
  }

  // The info column next to (or below) the certificate: Scenarios, Type, Issued, ID…
  function findDetails(cert) {
    const modal = findModals().filter((m) => m.contains(cert)) // outermost popup around it
      .reduce((a, m) => (!a || m.contains(a) ? m : a), null);
    const cr = cert.getBoundingClientRect();
    let levels = 0;
    for (let n = cert; n.parentElement && n.parentElement !== document.body; n = n.parentElement) {
      if (n === modal || (!modal && ++levels > 4)) break;
      const sibs = [...n.parentElement.children].filter((s) => {
        if (s === n || s.hasAttribute(UI_ATTR) || !isShown(s)) return false;
        if ((s.innerText || '').trim().length < 8) return false;
        const r = s.getBoundingClientRect();
        if (r.width < 100 || r.height < 40) return false;
        if (r.bottom <= cr.top + 4) return false; // a header bar above the certificate
        // text printed *on* the certificate (e.g. the name over a background image) isn't details
        const ow = Math.max(0, Math.min(r.right, cr.right) - Math.max(r.left, cr.left));
        const oh = Math.max(0, Math.min(r.bottom, cr.bottom) - Math.max(r.top, cr.top));
        if (ow * oh > area(r) * 0.2) return false;
        return area(r) < area(cr) * 3;
      });
      if (sibs.length) return biggest(sibs);
    }
    return null;
  }

  const INHERITED = ['color', 'font-family', 'font-size', 'font-weight', 'font-style', 'line-height',
    'letter-spacing', 'text-transform', 'font-feature-settings', 'font-variant-numeric',
    '-webkit-font-smoothing', 'text-rendering', 'word-spacing'];
  const ACTION_TEXT = /^(download|share|copy|print|close|linkedin|twitter|x|×|✕|✖|save|export|view)?$/i;

  // Re-draw the details column at the certificate's width, on top of the page, so it can be
  // photographed and placed under the certificate. Undone by cleanupDetails().
  async function prepareDetails() {
    cleanupDetails();
    const cert = state.target;
    const details = cert && cert.isConnected ? findDetails(cert) : null;
    if (!details) return { ok: false };
    const certRect = contentRect(cert);
    const parentStyle = getComputedStyle(details.parentElement);
    const background = effectiveBg(details);

    const wrap = document.createElement('div');
    wrap.setAttribute(TMP_ATTR, '');
    for (let i = 0; i < parentStyle.length; i++) {
      const p = parentStyle[i];
      if (p.startsWith('--')) wrap.style.setProperty(p, parentStyle.getPropertyValue(p));
    }
    for (const p of INHERITED) wrap.style.setProperty(p, parentStyle.getPropertyValue(p));
    const fixed = {
      position: 'fixed', left: '0px', top: '0px', right: 'auto', bottom: 'auto',
      width: `${Math.round(certRect.width)}px`, 'max-width': 'none', margin: '0', padding: '0 0 2px 0',
      'box-sizing': 'border-box', 'z-index': '2147483647', background, transform: 'none',
      display: 'block', visibility: 'visible', opacity: '1',
    };
    for (const [k, v] of Object.entries(fixed)) wrap.style.setProperty(k, v, 'important');

    const clone = details.cloneNode(true);
    clone.querySelectorAll('button, [role="button"]').forEach((b) => {
      if (ACTION_TEXT.test((b.textContent || '').trim())) b.remove();
    });
    const srcCanvases = details.querySelectorAll('canvas');
    clone.querySelectorAll('canvas').forEach((c, i) => {
      try { c.getContext('2d').drawImage(srcCanvases[i], 0, 0); } catch { /* tainted */ }
    });
    const fit = {
      width: '100%', 'max-width': 'none', 'min-width': '0', height: 'auto', 'max-height': 'none',
      margin: '0', position: 'static', transform: 'none', overflow: 'visible', flex: 'none',
    };
    for (const [k, v] of Object.entries(fit)) clone.style.setProperty(k, v, 'important');
    wrap.appendChild(clone);

    (document.body || document.documentElement).appendChild(wrap);
    state.detailsClone = wrap;
    await frame();
    await frame();
    // Native <dialog>s live in the browser's "top layer", above any z-index: go inside it.
    if (!topAtCenter(wrap)) {
      const dlg = cert.closest('dialog[open]') || findModals().find((m) => m.contains(cert));
      if (dlg) {
        dlg.appendChild(wrap);
        await frame();
        await frame();
      }
    }
    // Whole pixels strictly inside the copy, so none of the page behind it leaks in.
    const r = wrap.getBoundingClientRect();
    const x = Math.ceil(r.left);
    const y = Math.ceil(r.top);
    return {
      ok: true,
      x,
      y,
      width: Math.floor(r.right) - x,
      height: Math.floor(r.bottom) - y,
      scrollX: window.scrollX,
      scrollY: window.scrollY,
      viewportWidth: vpW(),
      viewportHeight: vpH(),
      background,
    };
  }

  function cleanupDetails() {
    state.detailsClone?.remove();
    state.detailsClone = null;
    document.querySelectorAll(`[${TMP_ATTR}]`).forEach((n) => n.remove());
    return { ok: true };
  }

  // ---------- branding for the watermark: name, certificate ID, logo ----------
  async function getBranding(opts) {
    const cert = state.target && state.target.isConnected ? state.target : null;
    // If a text-less layer on top of the certificate was picked, read the text from the box
    // it covers (an ancestor of about the same size).
    let textHost = cert;
    if (cert) {
      const ca = area(cert.getBoundingClientRect());
      for (let n = cert.parentElement; n && (textHost.innerText || '').trim().length < 10; n = n.parentElement) {
        if (area(n.getBoundingClientRect()) > ca * 1.2) break;
        textHost = n;
      }
    }
    const lines = (textHost?.innerText || '').split('\n').map((t) => t.trim()).filter(Boolean);
    const siteName = document.querySelector('meta[property="og:site_name"]')?.content || '';
    const brand = (lines[0] && lines[0].length >= 3 && lines[0].length <= 40 ? lines[0] : '') ||
      siteName || location.hostname.replace(/^(www|app)\./, '');
    const details = cert ? findDetails(cert) : null;
    const text = `${details?.innerText || ''}\n${textHost?.innerText || ''}`;
    const id = (text.match(/(?:^|\n)\s*ID\s*[:\n]\s*([A-Z0-9][A-Z0-9-]{3,40})/i) ||
      text.match(/\b([A-Z]{2,}-[A-Z0-9]{2,}(?:-[A-Z0-9]+)+)\b/) || [])[1] || '';
    // The site's own logo (navbar), not the emblem printed on the certificate.
    let logo = null;
    try { logo = await siteLogo(cert); } catch { /* none */ }
    return { brand: brand.toUpperCase(), id, logo };
  }

  // ---------- the site's logo ----------
  // 1) the logo image/SVG in the site's navigation (home link / "logo"-named), 2) the web-app
  // manifest's big icon, 3) the biggest declared site icon. Never anything inside the
  // certificate popup. Returned as a high-resolution PNG data URL.
  async function siteLogo(cert) {
    const skip = cert ? (findModals().filter((m) => m.contains(cert))
      .reduce((a, m) => (!a || m.contains(a) ? m : a), null) || cert) : null;
    const HINT = /logo|brand|gray.?swan|arena|\bgsa\b/i;
    const home = (el) => {
      const a = el.closest('a[href]');
      if (!a) return false;
      try {
        const u = new URL(a.getAttribute('href'), location.href);
        return u.origin === location.origin ? /^\/(arena\/?)?$/.test(u.pathname) : /grayswan/i.test(u.hostname);
      } catch { return false; }
    };
    const cands = [];
    for (const el of document.querySelectorAll('img, svg')) {
      if (el.tagName.toLowerCase() === 'svg' && el.parentElement?.closest('svg')) continue;
      if (skip && skip.contains(el)) continue;
      if (el.closest(`[${UI_ATTR}], [${TMP_ATTR}]`)) continue;
      if (typeof el.checkVisibility === 'function' && !el.checkVisibility({ checkVisibilityCSS: true })) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 16 || r.height < 10 || r.width > 700 || r.height > 220) continue;
      const label = [el.getAttribute('alt'), el.getAttribute('aria-label'), el.getAttribute('src'),
        el.getAttribute('class'), el.parentElement?.getAttribute('class'), el.closest('a')?.getAttribute('aria-label'),
        el.querySelector?.('title')?.textContent].join(' ');
      const hinted = HINT.test(label);
      const isHome = home(el);
      if (!hinted && !isHome) continue; // random header icons (menu, bell…) are not the logo
      let score = (hinted ? 3 : 0) + (isHome ? 3 : 0) + (/arena/i.test(label) ? 1 : 0);
      if (el.closest('header, nav, [role="banner"], [role="navigation"]')) score += 2;
      if (r.top + window.scrollY < 160) score += 1;
      if (r.width / r.height > 1.8) score += 1; // horizontal lockups are the usual site logo
      cands.push({ el, score });
    }
    cands.sort((x, y) => y.score - x.score);
    for (const { el } of cands.slice(0, 5)) {
      const png = el.tagName === 'IMG' ? await imgLogo(el) : await svgLogo(el);
      if (png) return png;
    }
    return (await manifestIcon()) || (await siteIcon());
  }

  async function imgLogo(img) {
    const src = img.currentSrc || img.src;
    const vector = /\.svg(\?|#|$)/i.test(src) || /^data:image\/svg/i.test(src);
    return (src && await urlToPng(src, vector)) || rasterizeLoaded(img, 0, 0, vector);
  }

  async function svgLogo(svg) {
    const clone = svg.cloneNode(true);
    // Class-based colours don't survive serialisation: bake the computed ones in.
    const src = [svg, ...svg.querySelectorAll('*')];
    const dst = [clone, ...clone.querySelectorAll('*')];
    const props = ['fill', 'stroke', 'stroke-width', 'opacity', 'fill-opacity', 'stroke-opacity',
      'stop-color', 'stop-opacity', 'fill-rule', 'clip-rule', 'stroke-linecap', 'stroke-linejoin',
      'display', 'visibility', 'font-family', 'font-size', 'font-weight', 'letter-spacing'];
    src.forEach((el, i) => {
      const cs = getComputedStyle(el);
      for (const p of props) dst[i].style.setProperty(p, cs.getPropertyValue(p));
    });
    const r = svg.getBoundingClientRect();
    if (!clone.getAttribute('viewBox')) {
      try {
        const bb = svg.getBBox();
        clone.setAttribute('viewBox', `${bb.x} ${bb.y} ${bb.width || r.width} ${bb.height || r.height}`);
      } catch {
        clone.setAttribute('viewBox', `0 0 ${r.width} ${r.height}`);
      }
    }
    const k = 1600 / Math.max(r.width, r.height); // vector: draw it big and sharp
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    clone.setAttribute('width', String(Math.round(r.width * k)));
    clone.setAttribute('height', String(Math.round(r.height * k)));
    clone.style.removeProperty('width');
    clone.style.removeProperty('height');
    const url = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(clone))}`;
    return rasterize(url, true);
  }

  // Web app manifest: usually has 192px / 512px icons.
  async function manifestIcon() {
    const link = document.querySelector('link[rel="manifest"]');
    if (!link) return null;
    try {
      const res = await fetch(link.href, { credentials: 'include' });
      const m = await res.json();
      const icons = (m.icons || []).map((i) => ({
        src: new URL(i.src, link.href).href,
        size: Math.max(...String(i.sizes || '0').split(/\s+/).map((x) => parseInt(x, 10) || 0)),
        vector: /svg/i.test(i.type || i.src),
      })).filter((i) => i.vector || i.size >= 128).sort((x, y) => (y.vector - x.vector) || (y.size - x.size));
      for (const ic of icons) {
        const png = await urlToPng(ic.src, ic.vector);
        if (png) return png;
      }
    } catch { /* no manifest */ }
    return null;
  }

  // Biggest declared site icon (last resort; tiny favicons are skipped).
  async function siteIcon() {
    const icons = [...document.querySelectorAll('link[rel~="icon"], link[rel~="apple-touch-icon"], link[rel="apple-touch-icon-precomposed"]')]
      .map((l) => ({
        href: l.href,
        vector: /svg/i.test(l.type || l.href),
        size: parseInt((l.getAttribute('sizes') || '').split(/x/i)[0], 10) || (/apple/.test(l.rel) ? 180 : 32),
      }))
      .filter((i) => i.vector || i.size >= 128)
      .sort((x, y) => (y.vector - x.vector) || (y.size - x.size));
    for (const ic of icons) {
      const png = await urlToPng(ic.href, ic.vector);
      if (png) return png;
    }
    return null;
  }

  async function urlToPng(url, vector) {
    try {
      const res = await fetch(url, { credentials: 'include' });
      if (!res.ok) return null;
      const blob = await res.blob();
      if (blob.size > 10e6) return null;
      const isSvg = vector || /svg/i.test(blob.type);
      const obj = URL.createObjectURL(blob);
      try { return await rasterize(obj, isSvg); } finally { URL.revokeObjectURL(obj); }
    } catch {
      return null;
    }
  }

  async function rasterize(src, vector) {
    const im = new Image();
    im.src = src;
    try { await im.decode(); } catch { return null; }
    return rasterizeLoaded(im, 0, 0, vector);
  }

  // Draw to a PNG, rejecting blank/tainted results. Vector logos are drawn ~1600px wide;
  // bitmaps are never blown up past their real size.
  function rasterizeLoaded(im, w0, h0, vector) {
    const w = im.naturalWidth || w0;
    const h = im.naturalHeight || h0;
    if (!w || !h) return null;
    const k = vector ? Math.min(1600 / Math.max(w, h), 32) : Math.min(1, 2048 / Math.max(w, h));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w * k));
    c.height = Math.max(1, Math.round(h * k));
    const ctx = c.getContext('2d');
    try {
      ctx.drawImage(im, 0, 0, c.width, c.height);
      const d = ctx.getImageData(0, 0, c.width, c.height).data;
      let ink = 0;
      for (let i = 3; i < d.length; i += 16) if (d[i] > 30) ink++;
      if (ink < (d.length / 16) * 0.02) return null; // essentially empty
      return c.toDataURL('image/png');
    } catch {
      return null; // cross-origin image without CORS
    }
  }

  function pdfSource(el) {
    const tag = el.tagName;
    const type = (el.getAttribute('type') || '').toLowerCase();
    const url = el.getAttribute('original-url') || (tag === 'OBJECT' ? el.data : el.src) || '';
    let docType = '';
    if (tag === 'IFRAME') {
      try { docType = el.contentDocument?.contentType || ''; } catch { /* cross-origin */ }
    }
    if (docType === 'application/pdf') return { url: el.contentDocument.URL || url, sure: true };
    if (!url || url === 'about:blank') return null;
    if (type.includes('pdf') || /^data:application\/pdf/i.test(url) || /\.pdf($|[?#])/i.test(url)) {
      return { url, sure: true };
    }
    if (/^blob:/i.test(url) || /pdf/i.test(url)) return { url, sure: false };
    return null;
  }

  function mediaCandidates() {
    const out = new Set();
    for (const el of document.querySelectorAll('img, canvas, svg, iframe, embed, object, video')) {
      if (el.tagName.toLowerCase() === 'svg' && el.parentElement?.closest('svg')) continue;
      const r = contentRect(el);
      if (r.width < 200 || r.height < 120 || !isShown(el)) continue;
      out.add(el);
    }
    // Certificates drawn as a big CSS background image (often with the name on top).
    let n = 0;
    for (const el of document.body ? document.body.querySelectorAll('*') : []) {
      if (++n > 8000) break;
      const r = el.getBoundingClientRect();
      if (r.width < 300 || r.height < 180) continue;
      const bg = getComputedStyle(el).backgroundImage;
      if (bg && bg.includes('url(') && isShown(el)) out.add(el);
    }
    return [...out];
  }

  function textCandidates(minArea) {
    const out = [];
    let n = 0;
    for (const el of document.body ? document.body.querySelectorAll('*') : []) {
      if (++n > 8000) break;
      if (/^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|HEAD|BUTTON|A)$/.test(el.tagName)) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 300 || r.height < 180) continue;
      const ratio = r.width / r.height;
      if (ratio < 0.55 || ratio > 2.2) continue;
      if (area(visibleRect(r)) < minArea) continue;
      if (!CERT_WORDS.test(el.textContent || '')) continue;
      if (!isShown(el) || !onTop(el)) continue;
      out.push(el);
    }
    return out;
  }

  const biggest = (els) => els.reduce((best, el) =>
    (!best || area(visibleRect(el.getBoundingClientRect())) > area(visibleRect(best.getBoundingClientRect())) ? el : best), null);
  const smallest = (els) => els.reduce((best, el) =>
    (!best || area(el.getBoundingClientRect()) < area(best.getBoundingClientRect()) ? el : best), null);

  function detect() {
    removeUI();
    state.target = null;
    const ct = document.contentType || '';

    // The tab itself is the certificate file.
    if (ct === 'application/pdf') {
      return { kind: 'pdf', url: location.href, sure: true, hasElement: false, desc: 'PDF file' };
    }
    if (ct.startsWith('image/') && !ct.includes('svg')) {
      state.target = document.querySelector('img');
      return { kind: 'image', url: location.href, hasElement: !!state.target, desc: 'image file' };
    }

    const VA = vpW() * vpH();
    const modals = findModals();
    const inModal = (el) => modals.some((m) => m !== el && m.contains(el));

    // 1) A PDF shown inside the page (iframe/embed/object).
    const pdfs = [];
    for (const el of document.querySelectorAll('iframe, embed, object')) {
      const r = el.getBoundingClientRect();
      if (r.width < 200 || r.height < 150 || !isShown(el) || !onTop(el)) continue;
      const src = pdfSource(el);
      if (src) pdfs.push({ el, src });
    }
    if (pdfs.length) {
      const pick = biggest(pdfs.filter((p) => inModal(p.el)).map((p) => p.el)) ||
        biggest(pdfs.map((p) => p.el));
      const { src } = pdfs.find((p) => p.el === pick);
      state.target = pick;
      return { kind: 'pdf', url: src.url, sure: src.sure, hasElement: true, desc: 'PDF file' };
    }

    // 2) The largest visible image / canvas / frame, preferring ones inside an open popup.
    const media = mediaCandidates().filter((el) =>
      area(visibleRect(contentRect(el))) >= VA * 0.05 && onTop(el));
    const mediaPick = biggest(media.filter(inModal)) || biggest(media);
    const topModal = biggest(modals);
    const panel = topModal ? modalPanel(topModal) : null;
    if (mediaPick) {
      // A badge/logo image inside a bordered certificate card → take the whole card.
      const card = enclosingCard(mediaPick, panel && panel.contains(mediaPick) ? panel : null);
      state.target = card || mediaPick;
      return { kind: 'element', hasElement: true, desc: describe(state.target) };
    }

    // 3) An HTML certificate: the tightest box that mentions "certificate" etc.
    const minArea = panel ? area(visibleRect(panel.getBoundingClientRect())) * 0.35 : VA * 0.12;
    const texts = textCandidates(minArea);
    const textPick = smallest(texts.filter(inModal)) || (panel ? null : smallest(texts));
    if (textPick) {
      state.target = textPick;
      return { kind: 'element', hasElement: true, desc: describe(textPick) };
    }

    // 4) Whatever popup is open.
    if (panel && area(visibleRect(panel.getBoundingClientRect())) >= VA * 0.15) {
      state.target = panel;
      return { kind: 'element', hasElement: true, desc: 'popup ' + describe(panel).replace(/^box /, '') };
    }

    return {
      kind: 'none',
      reason: "Couldn't find a certificate on this page. Click 'View' to open it first, " +
        "or use 'Select it myself'.",
    };
  }

  // The part of `el` not cut off by scrolling containers or the window edges.
  function visiblePart(el, r) {
    const v = { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
    for (let n = el.parentElement; n && n !== document.documentElement; n = n.parentElement) {
      const cs = getComputedStyle(n);
      const p = n.getBoundingClientRect();
      if (cs.overflowX !== 'visible') { v.left = Math.max(v.left, p.left); v.right = Math.min(v.right, p.right); }
      if (cs.overflowY !== 'visible') { v.top = Math.max(v.top, p.top); v.bottom = Math.min(v.bottom, p.bottom); }
      if (cs.position === 'fixed') break;
    }
    v.left = Math.max(v.left, 0);
    v.top = Math.max(v.top, 0);
    v.right = Math.min(v.right, vpW());
    v.bottom = Math.min(v.bottom, vpH());
    return { width: Math.max(0, v.right - v.left), height: Math.max(0, v.bottom - v.top) };
  }

  // ---------- measuring the chosen element right before the screenshot ----------
  async function measure() {
    removeUI();
    const el = state.target;
    if (!el || !el.isConnected) {
      return { error: 'The certificate is no longer on the page (was the popup closed?). Open it again and retry.' };
    }
    if (el.tagName === 'IMG' && !el.complete) {
      await Promise.race([new Promise((r) => el.addEventListener('load', r, { once: true })), sleep(5000)]);
    }
    let r = contentRect(el);
    const fits = r.width <= vpW() && r.height <= vpH();
    const inView = r.left >= 0 && r.top >= 0 && r.right <= vpW() && r.bottom <= vpH();
    if (!inView) {
      el.scrollIntoView({ block: fits ? 'center' : 'start', inline: 'center', behavior: 'instant' });
      // wait until any smooth scrolling settles
      let prev = '';
      for (let i = 0; i < 40; i++) {
        await frame();
        r = contentRect(el);
        const key = `${r.left},${r.top}`;
        if (key === prev) break;
        prev = key;
      }
    }
    await frame();
    await frame();
    r = contentRect(el);
    const x = Math.floor(r.left);
    const y = Math.floor(r.top);
    const seen = visiblePart(el, r);
    return {
      x,
      y,
      width: Math.ceil(r.left + r.width) - x,
      height: Math.ceil(r.top + r.height) - y,
      hiddenWidth: Math.max(0, r.width - seen.width),
      hiddenHeight: Math.max(0, r.height - seen.height),
      scrollX: window.scrollX,
      scrollY: window.scrollY,
      viewportWidth: vpW(),
      viewportHeight: vpH(),
      dpr: window.devicePixelRatio || 1,
      naturalRatio: el.tagName === 'IMG' && el.naturalWidth ? el.naturalWidth / r.width : 0,
      hasDetails: !!findDetails(el),
      background: effectiveBg(el.parentElement || el),
    };
  }

  // ---------- fetch a file the page can see (blob:/data:/same-site URLs) ----------
  async function fetchData(url) {
    try {
      const res = await fetch(url, { credentials: 'include' });
      if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
      const buf = new Uint8Array(await res.arrayBuffer());
      const head = String.fromCharCode(...buf.subarray(0, 1024));
      let bin = '';
      for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
      return {
        ok: true,
        mime: (res.headers.get('content-type') || '').split(';')[0].trim(),
        isPdf: head.includes('%PDF-'),
        base64: btoa(bin),
        size: buf.length,
      };
    } catch (e) {
      return { ok: false, error: String(e && e.message || e) };
    }
  }

  // ---------- UI: toast + picker (in a shadow root so page CSS can't touch it) ----------
  function makeHost() {
    const host = document.createElement('div');
    host.setAttribute(UI_ATTR, '');
    host.style.cssText = 'all:initial;position:fixed;inset:0;z-index:2147483647;pointer-events:none;';
    const root = host.attachShadow({ mode: 'open' });
    root.innerHTML = `<style>
      :host{all:initial}
      *{box-sizing:border-box;font:13px/1.4 "Segoe UI",system-ui,-apple-system,Roboto,sans-serif}
      .toast{position:fixed;right:16px;bottom:16px;max-width:380px;padding:11px 14px;border-radius:6px;
        color:#e8ece9;background:#0f1210;border:1px solid #2f3531;border-left:3px solid #8b918d;
        box-shadow:0 8px 28px rgba(0,0,0,.45);pointer-events:auto;font-family:"Cascadia Mono",Consolas,monospace;font-size:12px}
      .toast.ok{border-left-color:#d4ff00;color:#f4ffc2}.toast.error{border-left-color:#ff6b6b;color:#ffd5d5}
      .box{position:fixed;border:2px solid #d4ff00;background:rgba(212,255,0,.10);border-radius:2px;display:none;
        box-shadow:0 0 0 1px rgba(0,0,0,.6),0 0 22px rgba(212,255,0,.35)}
      .label{position:fixed;padding:2px 7px;border-radius:3px;background:#d4ff00;color:#0a0c0b;white-space:nowrap;display:none;
        font:700 11px "Cascadia Mono",Consolas,monospace;letter-spacing:.5px}
      .bar{position:fixed;left:50%;top:12px;transform:translateX(-50%);display:flex;gap:12px;align-items:center;
        padding:9px 12px;border-radius:6px;background:#0f1210;color:#e8ece9;border:1px solid #2f3531;
        box-shadow:0 8px 28px rgba(0,0,0,.5);pointer-events:auto;font-size:12px}
      .bar b{color:#d4ff00}
      kbd{padding:0 4px;border:1px solid #2f3531;border-radius:3px;font:11px "Cascadia Mono",Consolas,monospace;color:#e8ece9}
      button{all:unset;cursor:pointer;padding:4px 10px;border-radius:4px;border:1px solid #d4ff00;color:#d4ff00;
        font:700 11px "Cascadia Mono",Consolas,monospace;letter-spacing:1px;text-transform:uppercase}
      button:hover{background:rgba(212,255,0,.12)}
    </style>`;
    document.documentElement.appendChild(host);
    return { host, root };
  }

  function removeUI() {
    cleanupDetails();
    clearTimeout(state.toastTimer);
    state.toastHost?.remove();
    state.toastHost = null;
    if (state.picker) state.picker.cancel(true);
    document.querySelectorAll(`[${UI_ATTR}]`).forEach((n) => n.remove());
  }

  function toast({ text, kind = 'info', ms = 4500 } = {}) {
    clearTimeout(state.toastTimer);
    state.toastHost?.remove();
    const { host, root } = makeHost();
    const t = document.createElement('div');
    t.className = `toast ${kind}`;
    t.textContent = text;
    root.appendChild(t);
    state.toastHost = host;
    if (ms) state.toastTimer = setTimeout(() => { host.remove(); if (state.toastHost === host) state.toastHost = null; }, ms);
    return true;
  }

  function deepHit(x, y) {
    let el = document.elementFromPoint(x, y);
    while (el && el.shadowRoot) {
      const inner = el.shadowRoot.elementFromPoint(x, y);
      if (!inner || inner === el) break;
      el = inner;
    }
    return el;
  }

  const parentOf = (el) => el.parentElement || (el.getRootNode() instanceof ShadowRoot ? el.getRootNode().host : null);

  function startPicker() {
    removeUI();
    let preselected = null;
    try {
      const d = detect();
      if (d.hasElement) preselected = state.target;
    } catch { /* ignore */ }
    state.target = null;

    const { host, root } = makeHost();
    const wrap = document.createElement('div');
    root.appendChild(wrap);
    wrap.innerHTML = `
      <div class="box"></div><div class="label"></div>
      <div class="bar">
        <span>Click the <b>certificate</b> &nbsp;·&nbsp; <kbd>↑</kbd>/<kbd>↓</kbd> bigger/smaller &nbsp;·&nbsp;
          <kbd>Enter</kbd> save &nbsp;·&nbsp; <kbd>Esc</kbd> cancel</span>
        <button class="cancel">Cancel</button>
      </div>`;
    const box = root.querySelector('.box');
    const label = root.querySelector('.label');
    let current = null;
    const history = [];

    const draw = () => {
      if (!current || !current.isConnected) { box.style.display = label.style.display = 'none'; return; }
      const r = current.getBoundingClientRect();
      Object.assign(box.style, { display: 'block', left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });
      label.textContent = `${describe(current)} — click or press Enter to save`;
      label.style.display = 'block';
      label.style.left = `${Math.max(4, r.left)}px`;
      label.style.top = `${r.top > 26 ? r.top - 24 : Math.min(r.top + 4, vpH() - 24)}px`;
    };
    const setCurrent = (el) => { current = el; draw(); };
    const ours = (e) => e.composedPath().includes(host);
    const block = (e) => { if (ours(e)) return; e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation(); };

    const onMove = (e) => {
      if (ours(e)) return;
      const el = deepHit(e.clientX, e.clientY);
      if (!el || el === host || el === current) return;
      history.length = 0;
      setCurrent(el);
    };
    const onClick = (e) => {
      if (ours(e)) return;
      block(e);
      if (current) finish(current);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') { block(e); cancel(); }
      else if (e.key === 'Enter') { block(e); if (current) finish(current); }
      else if (e.key === 'ArrowUp' || e.key === '+' || e.key === '=') {
        block(e);
        const p = current && parentOf(current);
        if (p && p !== document.documentElement) { history.push(current); setCurrent(p); }
      } else if (e.key === 'ArrowDown' || e.key === '-') {
        block(e);
        if (history.length) setCurrent(history.pop());
      }
    };
    const blockTypes = ['mousedown', 'mouseup', 'pointerdown', 'pointerup', 'dblclick', 'auxclick', 'contextmenu'];
    window.addEventListener('mousemove', onMove, true);
    window.addEventListener('click', onClick, true);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('scroll', draw, true);
    window.addEventListener('resize', draw);
    blockTypes.forEach((t) => window.addEventListener(t, block, true));

    function cleanup() {
      window.removeEventListener('mousemove', onMove, true);
      window.removeEventListener('click', onClick, true);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('scroll', draw, true);
      window.removeEventListener('resize', draw);
      blockTypes.forEach((t) => window.removeEventListener(t, block, true));
      host.remove();
      state.picker = null;
    }
    function cancel(silent) {
      cleanup();
      if (!silent) toast({ text: 'Selection cancelled.' });
    }
    function finish(el) {
      cleanup();
      state.target = el;
      toast({ text: 'Saving certificate as PDF…', ms: 0 });
      chrome.runtime.sendMessage({ type: 'picked', desc: describe(el) }).catch(() => {
        toast({ text: 'Extension was reloaded — please try again.', kind: 'error' });
      });
    }

    root.querySelector('.cancel').addEventListener('click', () => cancel());
    state.picker = { cancel };
    if (preselected) setCurrent(preselected);
    return { ok: true };
  }

  window.__gsaCertPdf = {
    version: VERSION,
    detect, measure, fetchData, toast, startPicker, removeUI, prepareDetails, cleanupDetails,
    getBranding,
  };
})();
