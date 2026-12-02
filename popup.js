const DEFAULTS = { filename: 'GSA-Certificate', saveAs: false, layout: 'portrait', watermark: true };
const $ = (id) => document.getElementById(id);

function setStatus(text, kind = '') {
  $('status').textContent = text;
  $('status').className = kind;
}

function setBusy(busy) {
  $('auto').disabled = busy;
  $('pick').disabled = busy;
}

async function saveSettings() {
  await chrome.storage.local.set({
    filename: $('filename').value.trim() || DEFAULTS.filename,
    saveAs: $('saveAs').checked,
    layout: $('layout').value,
    watermark: $('watermark').checked,
  });
}

async function run(mode) {
  await saveSettings();
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab) return setStatus('No active tab.', 'error');
  setBusy(true);
  setStatus(mode === 'pick' ? 'Starting…' : 'Finding the certificate…');
  let res;
  try {
    res = await chrome.runtime.sendMessage({ type: 'run', mode, tabId: tab.id });
  } catch (e) {
    res = { ok: false, error: String((e && e.message) || e) };
  }
  setBusy(false);
  if (!res || !res.ok) return setStatus((res && res.error) || 'Something went wrong.', 'error');
  if (mode === 'pick') window.close(); // get out of the way so the page can be clicked
  else setStatus(res.message || 'Saved ✓', 'ok');
}

$('version').textContent = `v${chrome.runtime.getManifest().version}`;

(async () => {
  const s = await chrome.storage.local.get(DEFAULTS);
  $('filename').value = s.filename;
  $('saveAs').checked = !!s.saveAs;
  $('layout').value = s.layout === 'cert' ? 'cert' : 'portrait';
  $('watermark').checked = s.watermark !== false;
})();

$('filename').addEventListener('change', saveSettings);
$('saveAs').addEventListener('change', saveSettings);
$('layout').addEventListener('change', saveSettings);
$('watermark').addEventListener('change', saveSettings);
$('auto').addEventListener('click', () => run('auto'));
$('pick').addEventListener('click', () => run('pick'));
$('filename').addEventListener('keydown', (e) => { if (e.key === 'Enter') run('auto'); });
