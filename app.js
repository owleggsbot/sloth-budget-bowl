/* Sloth Budget Bowl
   Static, offline-first envelope budget planner.
   No backend, no API keys.
*/

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));

const STORAGE_KEY = 'slothBudgetBowl.v1';

const defaultState = () => ({
  month: new Date().toLocaleString(undefined, { month: 'short', year: 'numeric' }),
  income: 0,
  fixed: [], // {id, name, amount}
  envelopes: [], // {id, name, mode:'percent'|'amount', value}
  notes: '',
  weekMode: '4'
});

function uid(){
  return Math.random().toString(16).slice(2) + Date.now().toString(16);
}

function clampNumber(n){
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, n);
}

function money(n){
  const v = Number(n || 0);
  return v.toLocaleString(undefined, { style:'currency', currency: guessCurrency() });
}

function guessCurrency(){
  // Best-effort: uses locale currency if available; fallback USD.
  try{
    const fmt = new Intl.NumberFormat(undefined, { style:'currency', currency:'USD' });
    const parts = fmt.formatToParts(1);
    const c = parts.find(p => p.type === 'currency')?.value;
    // We can’t reverse lookup reliably; keep USD. (Honest, simple.)
    void c;
  }catch(e){}
  return 'USD';
}

function toast(msg){
  const el = $('#toast');
  $('#toastMsg').textContent = msg;
  el.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(()=> el.classList.remove('show'), 2200);
}

function safeParseJSON(s){
  try{ return JSON.parse(s); }catch(e){ return null; }
}

function loadState(){
  // Priority: share-link state (URL hash) then localStorage
  const hash = location.hash?.slice(1);
  if (hash && hash.startsWith('s=')){
    const payload = decodeURIComponent(hash.slice(2));
    const data = safeParseJSON(atob(payload));
    if (data && typeof data === 'object'){
      return normalizeState(data, { fromShare: true });
    }
  }

  const raw = localStorage.getItem(STORAGE_KEY);
  if (!raw) return defaultState();
  const parsed = safeParseJSON(raw);
  if (!parsed) return defaultState();
  return normalizeState(parsed);
}

function normalizeState(s, opts={}){
  const base = defaultState();
  const out = { ...base, ...s };
  out.income = clampNumber(Number(out.income));
  out.fixed = Array.isArray(out.fixed) ? out.fixed.map(f => ({
    id: f.id || uid(),
    name: String(f.name || '').slice(0, 80),
    amount: clampNumber(Number(f.amount))
  })).filter(f => f.name && f.amount >= 0) : [];

  out.envelopes = Array.isArray(out.envelopes) ? out.envelopes.map(e => ({
    id: e.id || uid(),
    name: String(e.name || '').slice(0, 80),
    mode: (e.mode === 'amount' ? 'amount' : 'percent'),
    value: clampNumber(Number(e.value))
  })).filter(e => e.name) : [];

  out.month = String(out.month || base.month).slice(0, 40);
  out.notes = String(out.notes || '').slice(0, 1200);
  out.weekMode = (out.weekMode === 'biweekly') ? 'biweekly' : '4';

  if (opts.fromShare){
    // Indicate that we won’t auto-save until user changes something.
    $('#storageState').textContent = 'loaded from link';
  }

  return out;
}

function saveState(){
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  $('#storageState').textContent = 'saved';
}

function sumFixed(){
  return state.fixed.reduce((a,f)=> a + Number(f.amount||0), 0);
}

function compute(){
  const income = clampNumber(Number(state.income));
  const fixedTotal = sumFixed();
  const remaining = Math.max(0, income - fixedTotal);

  // First allocate fixed-amount envelopes, then percent envelopes.
  const fixedEnvs = state.envelopes.filter(e => e.mode === 'amount');
  const percentEnvs = state.envelopes.filter(e => e.mode === 'percent');

  const fixedAlloc = fixedEnvs.map(e => ({...e, allocated: clampNumber(Math.min(remaining, Number(e.value||0)))}));
  const fixedAllocSum = fixedAlloc.reduce((a,e)=> a+e.allocated, 0);

  const afterFixed = Math.max(0, remaining - fixedAllocSum);

  const percentAlloc = percentEnvs.map(e => ({
    ...e,
    allocated: clampNumber(afterFixed * (Number(e.value||0)/100))
  }));

  const allocations = [...fixedAlloc, ...percentAlloc];
  const envTotal = allocations.reduce((a,e)=> a+e.allocated, 0);

  const unallocated = Math.max(0, remaining - envTotal);
  return { income, fixedTotal, remaining, allocations, envTotal, unallocated, afterFixed };
}

function render(){
  $('#month').value = state.month;
  $('#income').value = (state.income || '').toString();
  $('#notes').value = state.notes;
  $('#weekMode').value = state.weekMode;

  renderFixedList();
  renderEnvList();
  renderSummary();
  renderPrintSheet();
  renderWeekPreview();
}

function renderFixedList(){
  const el = $('#fxList');
  if (!state.fixed.length){
    el.innerHTML = '<div class="tiny">No fixed expenses yet. The sloth is unburdened.</div>';
    return;
  }
  el.innerHTML = state.fixed.map(f =>
    `<div class="row" style="margin:6px 0">
      <div style="flex:2"><span class="pill">${escapeHtml(f.name)}</span></div>
      <div class="num" style="flex:1">${escapeHtml(money(f.amount))}</div>
      <div style="flex:0"><button class="secondary" data-fx-del="${f.id}">Remove</button></div>
    </div>`
  ).join('');

  $$('[data-fx-del]').forEach(btn => {
    btn.onclick = () => {
      state.fixed = state.fixed.filter(f => f.id !== btn.getAttribute('data-fx-del'));
      saveState();
      render();
      toast('Fixed expense removed.');
    };
  });
}

function renderEnvList(){
  const el = $('#envList');
  if (!state.envelopes.length){
    el.innerHTML = '<div class="tiny">No envelopes yet. Add a few: groceries, fun, savings, tiny treats.</div>';
    return;
  }
  el.innerHTML = state.envelopes.map(e => {
    const rule = e.mode === 'amount' ? `${money(e.value)} fixed` : `${Number(e.value||0)}%`;
    return `<div class="row" style="margin:6px 0">
      <div style="flex:2"><span class="pill"><span class="dot" style="background:${colorForId(e.id)}"></span>${escapeHtml(e.name)}</span></div>
      <div class="num" style="flex:1">${escapeHtml(rule)}</div>
      <div style="flex:0"><button class="secondary" data-env-del="${e.id}">Remove</button></div>
    </div>`;
  }).join('');

  $$('[data-env-del]').forEach(btn => {
    btn.onclick = () => {
      state.envelopes = state.envelopes.filter(e => e.id !== btn.getAttribute('data-env-del'));
      saveState();
      render();
      toast('Envelope removed.');
    };
  });
}

function renderSummary(){
  const c = compute();
  const status = $('#pillStatus');
  const ok = (c.income > 0);
  const leftover = c.unallocated;
  const fixedOver = sumFixed() > c.income && c.income > 0;

  if (!ok) status.textContent = '🦥 Start by adding your income.';
  else if (fixedOver) status.textContent = '🦥 Fixed expenses exceed income. This is a reality-check bowl.';
  else if (leftover > 0.01) status.textContent = '🦥 You have unassigned funds. Give them a branch.';
  else status.textContent = '🦥 Bowl balanced. Slow, steady, funded.';

  const summary = `
    <div class="row">
      <div class="pill">Income <span class="num">${money(c.income)}</span></div>
      <div class="pill">Fixed <span class="num ${fixedOver ? 'bad':''}">${money(c.fixedTotal)}</span></div>
      <div class="pill">Remaining <span class="num">${money(c.remaining)}</span></div>
    </div>
    <div class="hr"></div>
    <div class="row">
      <div class="pill">Envelope total <span class="num">${money(c.envTotal)}</span></div>
      <div class="pill">Unallocated <span class="num ${c.unallocated>0.01 ? 'accent2':''}">${money(c.unallocated)}</span></div>
    </div>
  `;

  $('#summary').innerHTML = summary;

  // Table
  const body = $('#envTable');
  const rows = c.allocations.map(e => {
    const rule = e.mode === 'amount' ? `${money(e.value)} fixed` : `${Number(e.value||0)}%`;
    return `
      <tr>
        <td>
          <div class="envelopeName"><span class="dot" style="background:${colorForId(e.id)}"></span>
            <div>${escapeHtml(e.name)}</div>
          </div>
        </td>
        <td class="num">${escapeHtml(rule)}</td>
        <td class="num right">${escapeHtml(money(e.allocated))}</td>
        <td class="right"><button class="secondary" data-env-del2="${e.id}">×</button></td>
      </tr>
    `;
  }).join('');

  body.innerHTML = rows || `
    <tr>
      <td colspan="4" class="tiny">No envelopes to allocate yet.</td>
    </tr>
  `;

  $$('[data-env-del2]').forEach(btn => {
    btn.onclick = () => {
      state.envelopes = state.envelopes.filter(e => e.id !== btn.getAttribute('data-env-del2'));
      saveState();
      render();
    };
  });
}

function renderWeekPreview(){
  const c = compute();
  const el = $('#weekPreview');
  if (!c.allocations.length){
    el.innerHTML = '<div class="tiny">Add envelopes to see a weekly pacing suggestion.</div>';
    return;
  }
  const mode = state.weekMode;
  const divisor = mode === 'biweekly' ? 2 : 4;
  const label = mode === 'biweekly' ? 'paycheck' : 'week';

  const lines = c.allocations.map(e => {
    const per = e.allocated / divisor;
    return `<div class="row" style="margin:6px 0">
      <div style="flex:2"><span class="pill"><span class="dot" style="background:${colorForId(e.id)}"></span>${escapeHtml(e.name)}</span></div>
      <div class="num" style="flex:1">${escapeHtml(money(per))} / ${label}</div>
    </div>`;
  }).join('');

  el.innerHTML = `<div class="tiny">Suggested pacing (${divisor}×):</div>${lines}`;
}

function renderPrintSheet(){
  const c = compute();
  const month = escapeHtml(state.month || '');
  const notes = escapeHtml(state.notes || '');

  const fixedRows = (state.fixed.length ? state.fixed : [{name:'(none)', amount:0}]).map(f =>
    `<tr><td>${escapeHtml(f.name)}</td><td>${escapeHtml(money(f.amount))}</td></tr>`
  ).join('');

  const allocRows = (c.allocations.length ? c.allocations : [{name:'(none)', allocated:0}]).map(e =>
    `<tr><td>${escapeHtml(e.name)}</td><td>${escapeHtml(money(e.allocated))}</td></tr>`
  ).join('');

  $('#printSheet').innerHTML = `
    <div class="printTitle">
      <div>
        <h2>Sloth Budget Bowl</h2>
        <div class="meta">Month: <b>${month}</b></div>
      </div>
      <div class="meta">Generated locally · no accounts · no server</div>
    </div>

    <div class="printBoxes">
      <div class="printBox">
        <h3>Bowl summary</h3>
        <table class="printTable">
          <tr><th>Income</th><th class="right">${escapeHtml(money(c.income))}</th></tr>
          <tr><td>Fixed expenses</td><td class="right">${escapeHtml(money(c.fixedTotal))}</td></tr>
          <tr><td>Remaining</td><td class="right">${escapeHtml(money(c.remaining))}</td></tr>
          <tr><td>Envelope total</td><td class="right">${escapeHtml(money(c.envTotal))}</td></tr>
          <tr><td>Unallocated</td><td class="right">${escapeHtml(money(c.unallocated))}</td></tr>
        </table>
      </div>

      <div class="printBox">
        <h3>Notes</h3>
        <div style="font-size:12px;white-space:pre-wrap;min-height:120px">${notes || '<span style="color:#6a8f80">(none)</span>'}</div>
      </div>

      <div class="printBox">
        <h3>Fixed expenses</h3>
        <table class="printTable">
          <thead><tr><th>Name</th><th>Amount</th></tr></thead>
          <tbody>${fixedRows}</tbody>
        </table>
      </div>

      <div class="printBox">
        <h3>Envelopes</h3>
        <table class="printTable">
          <thead><tr><th>Envelope</th><th>Allocated</th></tr></thead>
          <tbody>${allocRows}</tbody>
        </table>
      </div>
    </div>
  `;
}

function escapeHtml(s){
  return String(s).replace(/[&<>\"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}

function colorForId(id){
  // Stable pastel-ish colors based on id.
  const colors = ['#7cf7c2','#ffd38a','#7cbcff','#ff9ccf','#a9ff7c','#ffb07c','#b5a6ff'];
  let h = 0;
  for (let i=0;i<id.length;i++) h = (h*31 + id.charCodeAt(i)) >>> 0;
  return colors[h % colors.length];
}

async function copyShareLink(){
  const payload = btoa(JSON.stringify(state));
  const url = `${location.origin}${location.pathname}#s=${encodeURIComponent(payload)}`;
  await navigator.clipboard.writeText(url);
  toast('Share link copied. (Contains your plan; don\'t share it publicly if it\'s sensitive.)');
}

function downloadSheetPNG(){
  // We render printSheet HTML onto a canvas by using SVG foreignObject.
  // It’s not perfect everywhere, but works in modern Chromium-based browsers.
  const node = $('#printSheet');
  const width = 980;
  const height = Math.max(700, node.scrollHeight + 40);

  const html = `<!doctype html><html><head><meta charset="utf-8"/>
    <style>
      body{margin:0;font-family:ui-sans-serif, system-ui;}
      .printSheet{padding:24px;color:#102219;background:#fff;width:${width}px;}
      .printTitle{display:flex;justify-content:space-between;align-items:flex-end;gap:10px}
      .printTitle h2{margin:0;font-size:22px}
      .printTitle .meta{font-size:12px;color:#35584a}
      .printBoxes{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-top:14px}
      .printBox{border:1px solid #b8d7c9;border-radius:12px;padding:12px}
      .printBox h3{margin:0 0 8px;font-size:14px}
      .printTable{width:100%;border-collapse:collapse}
      .printTable th,.printTable td{border-bottom:1px solid #d7eee4;padding:6px 0;font-size:12px;text-align:left}
      .printTable td:last-child,.printTable th:last-child{text-align:right}
    </style></head><body>
    <div class="printSheet">${node.innerHTML}</div>
    </body></html>`;

  const svg = `
    <svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
      <foreignObject width="100%" height="100%">
        <div xmlns="http://www.w3.org/1999/xhtml">${html}</div>
      </foreignObject>
    </svg>`;

  const blob = new Blob([svg], {type:'image/svg+xml;charset=utf-8'});
  const url = URL.createObjectURL(blob);

  const img = new Image();
  img.onload = () => {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0,0,width,height);
    ctx.drawImage(img, 0, 0);

    URL.revokeObjectURL(url);

    canvas.toBlob((png) => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(png);
      a.download = `sloth-budget-bowl-${(state.month||'month').replace(/[^a-z0-9]+/gi,'-').toLowerCase()}.png`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      toast('Sheet PNG downloaded.');
    }, 'image/png');
  };
  img.onerror = () => {
    URL.revokeObjectURL(url);
    toast('PNG export failed in this browser. Try Print instead.');
  };
  img.src = url;
}

function setupEvents(){
  $('#month').addEventListener('input', () => { state.month = $('#month').value; saveState(); render(); });
  $('#income').addEventListener('input', () => { state.income = clampNumber(Number($('#income').value)); saveState(); render(); });
  $('#notes').addEventListener('input', () => { state.notes = $('#notes').value; saveState(); renderPrintSheet(); });

  $('#btnFxAdd').onclick = () => {
    const name = $('#fxName').value.trim();
    const amt = clampNumber(Number($('#fxAmt').value));
    if (!name){ toast('Add a name for the fixed expense.'); return; }
    if (!Number.isFinite(amt) || amt < 0){ toast('Add a valid amount.'); return; }
    state.fixed.push({ id: uid(), name, amount: amt });
    $('#fxName').value = '';
    $('#fxAmt').value = '';
    saveState();
    render();
    toast('Fixed expense added.');
  };

  $('#btnEnvAdd').onclick = () => {
    const name = $('#envName').value.trim();
    const mode = $('#envMode').value;
    const val = clampNumber(Number($('#envVal').value));
    if (!name){ toast('Add an envelope name.'); return; }
    if (!Number.isFinite(val) || val < 0){ toast('Add a valid value.'); return; }
    state.envelopes.push({ id: uid(), name, mode, value: val });
    $('#envName').value = '';
    $('#envVal').value = '';
    saveState();
    render();
    toast('Envelope added.');
  };

  $('#btnRecalc').onclick = () => {
    state.weekMode = $('#weekMode').value;
    saveState();
    renderWeekPreview();
    toast('Weekly pacing updated.');
  };

  $('#btnShare').onclick = async () => {
    try{ await copyShareLink(); }
    catch(e){ toast('Clipboard blocked. Copy the URL manually.'); }
  };

  $('#btnExport').onclick = () => downloadSheetPNG();
  $('#btnPrint').onclick = () => window.print();

  $('#btnReset').onclick = () => {
    if (!confirm('Reset Sloth Budget Bowl? This clears local data on this device.')) return;
    localStorage.removeItem(STORAGE_KEY);
    location.hash = '';
    state = defaultState();
    saveState();
    render();
    toast('Reset complete.');
  };
}

// PWA
function setupSW(){
  if (!('serviceWorker' in navigator)) return;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(()=>{});
  });
}

let state = null;
function init(){
  state = loadState();
  // If loaded from share link, we still save once on first render to keep behavior consistent.
  saveState();
  setupEvents();
  setupSW();
  render();
}

init();
