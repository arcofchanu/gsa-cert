// Service worker: finds the certificate in the active tab, captures it and downloads a PDF.

const DEFAULTS = { filename: 'GSA-Certificate', saveAs: false, layout: 'portrait', watermark: true };
const TARGET_LONG_SIDE_PX = 3508; // ≈ A4 at 300 dpi
const MAX_PIXELS = 40e6;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const errText = (e) => String((e && e.message) || e || 'Unknown error');

// ---------- messages from popup / page ----------
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.target === 'offscreen') return false;

  if (msg.type === 'run') {
    (async () => {
      const tab = await chrome.tabs.get(msg.tabId);
      return msg.mode === 'pick' ? startPick(tab) : runAuto(tab);
    })().then(
      (r) => sendResponse({ ok: true, ...r }),
      (e) => sendResponse({ ok: false, error: errText(e) }),
    );
    return true;
  }

  if (msg.type === 'picked' && sender.tab) {
    const tab = sender.tab;
    getSettings()
      .then((s) => captureAndSave(tab, s))
      .then((r) => toast(tab.id, r.message, 'ok'))
      .catch((e) => toast(tab.id, errText(e), 'error'));
    return false;
  }
  return false;
});

chrome.commands.onCommand.addListener((command, tab) => {
  if (command !== 'save-certificate' || !tab) return;
  runAuto(tab).catch(() => { /* already reported in the page */ });
});

// ---------- main flows ----------
async function runAuto(tab) {
  try {
    const result = await autoSave(tab);
    toast(tab.id, result.message, 'ok');
    return result;
  } catch (e) {
    toast(tab.id, errText(e), 'error');
    throw e;
  }
}

async function autoSave(tab) {
  const settings = await getSettings();
  assertAllowed(tab);

  const injected = await inject(tab.id);
  if (!injected.ok) {
    // Some tabs that show a PDF directly refuse scripts; just download the file itself.
    if (/^(https?|blob):/i.test(tab.url || '')) {
      await downloadUrl(tab.url, settings);
      return { message: `Saved ${fileName(settings)} ✓` };
    }
    throw new Error(`Can't access this page: ${injected.error}`);
  }

  const det = await callContent(tab.id, 'detect');
  if (!det) throw new Error('Could not inspect the page. Reload it and try again.');
  if (det.error) throw new Error(det.error);

  if (det.kind === 'pdf') {
    if (det.sure && /^https?:/i.test(det.url)) {
      await downloadUrl(det.url, settings);
      return { message: `Saved the original certificate PDF as ${fileName(settings)} ✓` };
    }
    const data = await callContent(tab.id, 'fetchData', det.url);
    if (data && data.ok && data.isPdf) {
      await downloadBase64(data.base64, 'application/pdf', settings);
      return { message: `Saved the original certificate PDF as ${fileName(settings)} ✓` };
    }
    if (data && data.ok && /^image\//.test(data.mime)) {
      await imageToPdfAndSave({ base64: data.base64, mime: data.mime }, settings, tab);
      return { message: `Saved ${fileName(settings)} ✓` };
    }
    if (!det.hasElement) {
      await downloadUrl(det.url, settings);
      return { message: `Saved ${fileName(settings)} ✓` };
    }
    // Not really a PDF after all: fall through and screenshot the frame.
  }

  if (det.kind === 'image') {
    const data = await callContent(tab.id, 'fetchData', det.url);
    if (data && data.ok) {
      await imageToPdfAndSave({ base64: data.base64, mime: data.mime || 'image/png' }, settings, tab);
      return { message: `Saved ${fileName(settings)} (full resolution) ✓` };
    }
    if (!det.hasElement) throw new Error(`Could not read the image: ${data && data.error}`);
  }

  if (det.kind === 'none') throw new Error(det.reason);

  return captureAndSave(tab, settings, det.desc);
}

async function startPick(tab) {
  assertAllowed(tab);
  const injected = await inject(tab.id);
  if (!injected.ok) throw new Error(`Can't access this page: ${injected.error}`);
  const res = await callContent(tab.id, 'startPicker');
  if (!res || !res.ok) throw new Error((res && res.error) || 'Could not start the selector on this page.');
  return { message: 'Click the certificate on the page.' };
}

async function captureAndSave(tab, settings, desc) {
  const shot = await captureTarget(tab, settings);
  await imageToPdfAndSave(shot, settings, tab);
  return { message: `Saved ${fileName(settings)} ✓${desc ? ` (${desc})` : ''}` };
}

// ---------- screenshot of the chosen element ----------
async function captureTarget(tab, settings) {
  const dbg = { tabId: tab.id };
  let attached = false;
  try {
    await chrome.debugger.attach(dbg, '1.3');
    attached = true;
  } catch (e) {
    console.warn('debugger attach failed, using visible-tab capture', e);
  }
  let zoomState = null;

  try {
    // Attaching shows a "started debugging" bar that resizes the page — let the layout settle.
    if (attached) await sleep(450);
    let m = await measureTarget(tab.id);
    // The screenshot "clip" is in device-independent pixels, i.e. CSS pixels × browser zoom.
    // (At 90% zoom, passing CSS pixels shifts and cuts the capture.)
    let zoom = (await chrome.tabs.getZoom(tab.id).catch(() => 1)) || 1;

    // Part of the certificate hidden inside a scrolling popup / below the window edge?
    // Zoom this tab out step by step until it all fits (restored afterwards). The capture
    // resolution doesn't drop: it's set in CSS pixels, independent of zoom.
    if (m.hiddenHeight > 2 || m.hiddenWidth > 2) {
      zoomState = { zoom, settings: await chrome.tabs.getZoomSettings(tab.id).catch(() => null) };
      await chrome.tabs.setZoomSettings(tab.id, { mode: 'automatic', scope: 'per-tab' }).catch(() => {});
      for (const f of [0.85, 0.75, 0.67, 0.5, 0.4, 0.33]) {
        const z = Math.max(0.25, zoomState.zoom * f);
        if (z >= zoom - 0.001) continue;
        zoom = z;
        await chrome.tabs.setZoom(tab.id, zoom);
        await sleep(500);
        m = await measureTarget(tab.id);
        if (m.hiddenHeight <= 2 && m.hiddenWidth <= 2) break;
      }
    }

    if (attached) {
      // Output pixels per CSS pixel (clip.scale × devicePixelRatio).
      const longSide = Math.max(m.width, m.height);
      const wantedPx = Math.min(4, Math.max(2, TARGET_LONG_SIDE_PX / longSide, m.naturalRatio || 0));
      const capPx = Math.min(Math.sqrt(MAX_PIXELS / (m.width * m.height)), 16000 / longSide);
      const outPx = Math.min(wantedPx, capPx);
      const shoot = async (r, format) => {
        const outside = r.x < 0 || r.y < 0 ||
          r.x + r.width > r.viewportWidth + 1 || r.y + r.height > r.viewportHeight + 1;
        const res = await chrome.debugger.sendCommand(dbg, 'Page.captureScreenshot', {
          format,
          ...(format === 'jpeg' ? { quality: 95 } : {}),
          captureBeyondViewport: outside,
          clip: {
            x: Math.max(0, r.x + r.scrollX) * zoom,
            y: Math.max(0, r.y + r.scrollY) * zoom,
            width: r.width * zoom,
            height: r.height * zoom,
            scale: Math.max(0.25, outPx / (m.dpr || 1)),
          },
        });
        return res.data;
      };

      if (settings.layout === 'portrait' && m.hasDetails) {
        const main = await shoot(m, 'png');
        const d = await callContent(tab.id, 'prepareDetails');
        try {
          if (d && d.ok && d.width > 2 && d.height > 2) {
            const details = await shoot(d, 'png');
            return {
              compose: true,
              main: { base64: main, mime: 'image/png' },
              details: { base64: details, mime: 'image/png' },
              background: d.background || m.background,
            };
          }
        } finally {
          await callContent(tab.id, 'cleanupDetails').catch(() => {});
        }
        return { base64: main, mime: 'image/png', background: m.background };
      }
      // With a watermark the image is re-composed anyway, so keep it lossless until then.
      const fmt = settings.watermark ? 'png' : 'jpeg';
      return { base64: await shoot(m, fmt), mime: `image/${fmt}`, background: m.background };
    }

    // Fallback (lower resolution): screenshot of the visible tab, cropped.
    const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
    return {
      dataUrl,
      crop: { x: m.x, y: m.y, width: m.width, height: m.height, viewportWidth: m.viewportWidth },
      background: m.background,
    };
  } finally {
    if (zoomState) {
      await chrome.tabs.setZoom(tab.id, zoomState.zoom).catch(() => {});
      if (zoomState.settings) {
        const { mode, scope } = zoomState.settings;
        await chrome.tabs.setZoomSettings(tab.id, { mode, scope }).catch(() => {});
      }
    }
    if (attached) await chrome.debugger.detach(dbg).catch(() => {});
  }
}

async function measureTarget(tabId) {
  const m = await callContent(tabId, 'measure');
  if (!m) throw new Error('Could not measure the certificate on the page.');
  if (m.error) throw new Error(m.error);
  if (m.width < 2 || m.height < 2) throw new Error('The selected element has no size.');
  return m;
}

// ---------- PDF building + downloads (via an offscreen document, which can make blob URLs) ----------
async function imageToPdfAndSave(image, settings, tab) {
  let res;
  if (image.compose || settings.watermark) {
    let watermark = null;
    if (settings.watermark) {
      const b = await callContent(tab.id, 'getBranding').catch(() => null);
      watermark = {
        brand: (b && !b.error && b.brand) || '',
        id: (b && b.id) || '',
        logo: (b && b.logo) || null, // the site's own logo (navbar), as a PNG data URL
        date: localDate(),
      };
    }
    res = await offscreen({
      type: 'compose-pdf',
      title: baseName(settings),
      main: image.compose ? image.main : image,
      details: image.compose ? image.details : null,
      background: image.background,
      portrait: !!image.compose,
      watermark,
    });
  } else {
    res = await offscreen({ type: 'image-to-pdf', title: baseName(settings), ...image });
  }
  await downloadBlobUrl(res.url, settings);
}

async function downloadBase64(base64, mime, settings) {
  const res = await offscreen({ type: 'bytes-to-url', base64, mime });
  await downloadBlobUrl(res.url, settings);
}

async function downloadBlobUrl(url, settings) {
  try {
    await downloadUrl(url, settings);
  } finally {
    offscreen({ type: 'revoke', url }).catch(() => {});
  }
}

async function downloadUrl(url, settings) {
  let id;
  try {
    id = await chrome.downloads.download({
      url,
      filename: fileName(settings),
      saveAs: !!settings.saveAs,
      conflictAction: 'uniquify',
    });
  } catch (e) {
    throw new Error(`Download failed: ${errText(e)}`);
  }
  if (id === undefined) throw new Error(`Download failed: ${errText(chrome.runtime.lastError)}`);
  await waitForDownload(id);
}

function waitForDownload(id) {
  return new Promise((resolve, reject) => {
    const done = (fn, arg) => {
      clearTimeout(timer);
      chrome.downloads.onChanged.removeListener(listener);
      fn(arg);
    };
    const check = (item) => {
      if (!item) return;
      if (item.state === 'complete') done(resolve);
      else if (item.state === 'interrupted') {
        const reason = item.error || 'unknown';
        done(reject, new Error(reason === 'USER_CANCELED' ? 'Download cancelled.' : `Download failed (${reason}).`));
      }
    };
    const listener = (delta) => {
      if (delta.id !== id) return;
      check({ state: delta.state && delta.state.current, error: delta.error && delta.error.current });
    };
    // Don't hang forever (e.g. a slow "Save as" dialog) — the download keeps going anyway.
    const timer = setTimeout(() => done(resolve), 120000);
    chrome.downloads.onChanged.addListener(listener);
    chrome.downloads.search({ id }).then((items) => check(items[0]), () => {});
  });
}

let creatingOffscreen = null;
async function ensureOffscreen() {
  const url = chrome.runtime.getURL('offscreen.html');
  const contexts = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'], documentUrls: [url] });
  if (contexts.length) return;
  if (!creatingOffscreen) {
    creatingOffscreen = chrome.offscreen.createDocument({
      url: 'offscreen.html',
      reasons: ['BLOBS'],
      justification: 'Build the certificate PDF and hand it to the downloads API.',
    }).catch((e) => {
      if (!/single offscreen|already/i.test(errText(e))) throw e;
    }).finally(() => { creatingOffscreen = null; });
  }
  await creatingOffscreen;
}

async function offscreen(message) {
  await ensureOffscreen();
  const res = await chrome.runtime.sendMessage({ target: 'offscreen', ...message });
  if (!res || !res.ok) throw new Error((res && res.error) || 'PDF builder did not respond.');
  return res;
}

// ---------- page helpers ----------
const BLOCKED = /^(chrome|edge|about|chrome-extension|extension|devtools|view-source):|^https:\/\/(chromewebstore\.google\.com|chrome\.google\.com\/webstore|microsoftedge\.microsoft\.com\/addons)/i;

function assertAllowed(tab) {
  if (BLOCKED.test(tab.url || '')) {
    throw new Error('Browsers don\'t let extensions work on this page. Open the GSA certificate page and try again.');
  }
}

async function inject(tabId) {
  try {
    await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] });
    return { ok: true };
  } catch (e) {
    return { ok: false, error: errText(e) };
  }
}

async function callContent(tabId, fn, arg) {
  const [res] = await chrome.scripting.executeScript({
    target: { tabId },
    func: async (name, a) => {
      const api = window.__gsaCertPdf;
      if (!api) return { error: 'Helper script missing — reload the page and try again.' };
      try {
        return await api[name](a);
      } catch (e) {
        return { error: `Page helper failed (${name}): ${(e && e.message) || e}` };
      }
    },
    args: [fn, arg === undefined ? null : arg],
  });
  return res && res.result;
}

function toast(tabId, text, kind) {
  if (!text) return;
  callContent(tabId, 'toast', { text, kind, ms: kind === 'error' ? 9000 : 5000 }).catch(() => {});
}

function localDate(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

// ---------- settings ----------
async function getSettings() {
  return chrome.storage.local.get(DEFAULTS);
}

function baseName(settings) {
  return String(settings.filename || DEFAULTS.filename)
    .replace(/\.pdf$/i, '')
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_')
    .replace(/^[.\s]+|[.\s]+$/g, '')
    .slice(0, 120) || DEFAULTS.filename;
}

function fileName(settings) {
  return `${baseName(settings)}.pdf`;
}
