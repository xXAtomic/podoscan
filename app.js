/* PodoScan — app local de fichas podológicas.
 * Datos guardados en el servidor PocketBase de cada profesional (sincronizados entre equipos). Copia propia desde "Ajustes y respaldo".
 */
'use strict';

/* ---------------- utilidades ---------------- */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => { const a = 'abcdefghijklmnopqrstuvwxyz0123456789'; return [...crypto.getRandomValues(new Uint8Array(15))].map(x => a[x % 36]).join(''); };
const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const fmt = d => d ? d.slice(0, 10).split('-').reverse().join('-') : '—';
const age = b => { if (!b) return ''; const d = new Date(b), n = new Date(); let a = n.getFullYear() - d.getFullYear(); if (n < new Date(n.getFullYear(), d.getMonth(), d.getDate())) a--; return a; };
const byDateDesc = (a, b) => (b.fecha || '').localeCompare(a.fecha || '');
const getP = (o, p) => p.split('.').reduce((a, k) => a == null ? undefined : a[k], o);
const setP = (o, p, v) => { const ks = p.split('.'); let a = o; ks.slice(0, -1).forEach(k => { a[k] = a[k] && typeof a[k] === 'object' ? a[k] : {}; a = a[k]; }); a[ks.at(-1)] = v; };
const kbById = id => KB.find(k => k.id === id);
const diagName = d => { if (d?.startsWith('txt:')) return d.slice(4); const k = kbById(d); return k ? `${k.n}${k.cie ? ` (CIE-10 ${k.cie})` : ''}` : d; };

function toast(msg) { const t = document.createElement('div'); t.className = 'toast'; t.textContent = msg; document.body.appendChild(t); setTimeout(() => t.remove(), 2600); }
function modal(html) {
  const bg = document.createElement('div'); bg.className = 'modal-bg';
  bg.innerHTML = `<div class="modal">${html}</div>`;
  bg.addEventListener('click', e => { if (e.target === bg || e.target.closest('[data-close]')) bg.remove(); });
  document.body.appendChild(bg); return bg;
}

// Confirmación de acciones irreversibles dentro de la app (prompt() falla o se autocorrige en el celular).
// Se escribe una palabra clave; no importan mayúsculas, tildes ni espacios.
function confirmDanger({ title, body, word, button }) {
  const norm = t => (t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim().toUpperCase();
  return new Promise(resolve => {
    const m = modal(`<h2 style="margin-top:0">${title}</h2><div>${body}</div>
      <label style="margin-top:12px;display:block">Para confirmar, escribe <b>${esc(word)}</b></label>
      <input id="cdw" autocomplete="off" autocapitalize="characters" spellcheck="false">
      <div id="cde" class="small" style="color:var(--danger);min-height:1.2em;margin-top:4px"></div>
      <div class="row" style="margin-top:8px"><button type="button" data-close>Cancelar</button>
      <button type="button" class="danger" id="cdok" style="margin-left:auto">${button}</button></div>`);
    let done = false; const finish = v => { if (!done) { done = true; resolve(v); } };
    new MutationObserver((_, o) => { if (!m.isConnected) { o.disconnect(); finish(false); } }).observe(document.body, { childList: true });
    const ok = () => {
      if (norm($('#cdw', m).value) !== norm(word)) { $('#cde', m).textContent = `Escribe ${word} para confirmar.`; return; }
      finish(true); m.remove();
    };
    $('#cdok', m).onclick = ok;
    $('#cdw', m).onkeydown = e => { if (e.key === 'Enter') ok(); };
    setTimeout(() => $('#cdw', m).focus(), 50);
  });
}

function readForm(root) {
  const o = {};
  $$('[name]', root).forEach(el => {
    const n = el.name;
    if (el.type === 'checkbox') {
      if (el.dataset.multi !== undefined) { const cur = getP(o, n) || []; if (el.checked) cur.push(el.value); setP(o, n, cur); }
      else setP(o, n, el.checked);
    } else if (el.type === 'radio') { if (el.checked) setP(o, n, el.value); else if (getP(o, n) === undefined) setP(o, n, ''); }
    else if (el.type !== 'file') setP(o, n, el.value);
  });
  return o;
}
function fillForm(root, o) {
  $$('[name]', root).forEach(el => {
    const v = getP(o, el.name); if (v === undefined) return;
    if (el.type === 'checkbox') el.checked = el.dataset.multi !== undefined ? (Array.isArray(v) && v.includes(el.value)) : !!v;
    else if (el.type === 'radio') el.checked = v === el.value;
    else if (el.type !== 'file') el.value = v;
  });
}

/* ---------------- servidor (PocketBase) y sesión ---------------- */
// En el servidor la API está en el mismo dominio (/api). En desarrollo local (puerto 8765) apunta a PocketBase local.
const API = location.port === '8765' ? 'http://127.0.0.1:8090' : '';
const STORES = ['patients', 'evaluations', 'visits', 'photos', 'referrals', 'settings'];
const PB_ID = /^[a-z0-9]{15}$/;
const Auth = {
  get token() { return localStorage.getItem('pb_token'); },
  get user() { try { return JSON.parse(localStorage.getItem('pb_user')); } catch { return null; } },
  save(t, u) { localStorage.setItem('pb_token', t); localStorage.setItem('pb_user', JSON.stringify(u)); },
  clear() { localStorage.removeItem('pb_token'); localStorage.removeItem('pb_user'); },
};
async function api(method, path, body) {
  if (!navigator.onLine) throw new Error('Sin conexión a internet. PodoScan guarda todo en el servidor: conéctate para continuar.');
  let r;
  try {
    r = await fetch(API + path, { method, headers: { 'Content-Type': 'application/json', ...(Auth.token ? { Authorization: Auth.token } : {}) }, body: body ? JSON.stringify(body) : undefined });
  } catch { throw new Error('No se pudo conectar con el servidor de PodoScan. Revisa tu conexión.'); }
  if (r.status === 204) return null;
  const j = await r.json().catch(() => null);
  if (r.status === 401 && Auth.token) { Auth.clear(); route(); }
  if (!r.ok) { const e = new Error(j?.message || `Error del servidor (${r.status})`); e.status = r.status; e.data = j; throw e; }
  return j;
}
const enc = encodeURIComponent;
const flt = (store, pid) => `store='${store}'` + (pid ? ` && patientId='${pid}'` : '');
const REC = '/api/collections/records/records';
const DB = {
  async list(filter) {
    const out = [];
    for (let page = 1; ; page++) {
      const j = await api('GET', `${REC}?perPage=200&page=${page}&skipTotal=1&fields=id,data&filter=${enc(filter)}`);
      out.push(...j.items.map(i => ({ ...i.data, id: i.id })));
      if (j.items.length < 200) return out;
    }
  },
  all: s => DB.list(flt(s)),
  byPatient: (s, pid) => PB_ID.test(pid || '') ? DB.list(flt(s, pid)) : Promise.resolve([]),
  async count(s, pid) {
    if (pid && !PB_ID.test(pid)) return 0;
    return (await api('GET', `${REC}?perPage=1&fields=id&filter=${enc(flt(s, pid))}`)).totalItems;
  },
  async get(s, id) {
    if (!PB_ID.test(id || '')) return undefined;
    try { const i = await api('GET', `${REC}/${id}?fields=id,store,data`); return i.store === s ? { ...i.data, id: i.id } : undefined; }
    catch (e) { if (e.status === 404) return undefined; throw e; }
  },
  async put(s, o) {
    if (!PB_ID.test(o.id || '')) throw new Error('ID de registro inválido');
    const { id, ...data } = o;
    const body = { store: s, patientId: o.patientId || '', data };
    try { await api('PATCH', `${REC}/${id}`, body); }
    catch (e) { if (e.status !== 404) throw e; await api('POST', REC, { id, owner: Auth.user.id, ...body }); }
    return o;
  },
  async del(s, id) { try { await api('DELETE', `${REC}/${id}`); } catch (e) { if (e.status !== 404) throw e; } },
  async clear(s) { for (const r of await api('GET', `${REC}?perPage=500&fields=id&skipTotal=1&filter=${enc(flt(s))}`).then(j => j.items)) await DB.del(s, r.id); },
};
const cfgId = () => ('c' + Auth.user.id).slice(0, 15);
async function getCfg() { return (await DB.get('settings', cfgId())) || { id: cfgId(), nombre: Auth.user?.name || '' }; }

function viewLogin(msg) {
  document.body.classList.add('logged-out');
  app().innerHTML = `<div class="card" style="max-width:380px;margin:40px auto">
    <div style="text-align:center"><img src="icons/icon-192.png" width="72" height="72" alt=""><h1>PodoScan</h1><p class="muted">Fichas podológicas · inicia sesión</p></div>
    ${msg ? `<div class="alert warn">${esc(msg)}</div>` : ''}
    <form id="lf"><div><label>Email</label><input name="email" type="email" autocomplete="username" required></div>
    <div style="margin-top:8px"><label>Contraseña</label><input name="password" type="password" autocomplete="current-password" required></div>
    <button class="primary" type="submit" style="width:100%;justify-content:center;margin-top:14px">Entrar</button>
    <div id="lerr" class="small" style="color:var(--danger);margin-top:8px"></div></form>
    <p class="small muted" style="margin-top:14px">¿No tienes cuenta o olvidaste tu contraseña? Pídesela al administrador de PodoScan.</p></div>`;
  $('#lf').onsubmit = async e => {
    e.preventDefault(); const d = readForm(e.target); $('#lerr').textContent = '';
    try {
      const j = await api('POST', '/api/collections/users/auth-with-password', { identity: d.email.trim(), password: d.password });
      Auth.save(j.token, j.record); document.body.classList.remove('logged-out'); location.hash = '#/'; route();
    } catch (err) { $('#lerr').textContent = err.status === 400 ? 'Email o contraseña incorrectos.' : err.status === 429 ? 'Demasiados intentos. Espera un momento.' : err.message; }
  };
}
async function refreshSession() {
  if (!Auth.token || !navigator.onLine) return;
  try { const j = await api('POST', '/api/collections/users/auth-refresh'); Auth.save(j.token, j.record); }
  catch (e) { if ([401, 403, 404].includes(e.status)) { Auth.clear(); route(); } }
}
function logout() { if (!confirm('¿Cerrar sesión en este equipo?')) return; Auth.clear(); location.hash = '#/'; route(); }

/* ---------------- helpers de formulario ---------------- */
const opts = (arr) => arr.map(o => { const [v, t] = Array.isArray(o) ? o : [o, o]; return `<option value="${esc(v)}">${esc(t)}</option>`; }).join('');
const F = {
  t: (l, n, a = '') => `<div><label>${l}</label><input name="${n}" ${a}></div>`,
  n: (l, n, a = '') => F.t(l, n, `type="number" step="any" ${a}`),
  d: (l, n) => F.t(l, n, 'type="date"'),
  ta: (l, n, a = '') => `<div><label>${l}</label><textarea name="${n}" ${a}></textarea></div>`,
  s: (l, n, arr) => `<div><label>${l}</label><select name="${n}">${opts(arr)}</select></div>`,
  c: (n, l) => `<label class="check"><input type="checkbox" name="${n}">${l}</label>`,
  m: (n, vals) => `<div class="checks">${vals.map(v => `<label class="check"><input type="checkbox" name="${n}" value="${esc(v)}" data-multi>${esc(v)}</label>`).join('')}</div>`,
};
const SIDES = [['d', 'Pie derecho'], ['i', 'Pie izquierdo']];
const perFoot = fn => `<div class="grid g2">${SIDES.map(([s, t]) => `<div class="card" style="margin:0"><h3 style="margin-top:0">${t}</h3>${fn(s)}</div>`).join('')}</div>`;
const ZONAS = ['Hallux', '2º dedo', '3º dedo', '4º dedo', '5º dedo', 'Uñas', 'Interdigital', '1ª cabeza MT', '2ª–4ª cabezas MT', '5ª cabeza MT', 'Arco / mediopié', 'Borde lateral', 'Talón', 'Dorso', 'Tobillo / maléolos', 'Pierna'];
const PULSO = ['', 'Presente', 'Disminuido', 'Ausente'];

/* ---------------- cálculos clínicos ---------------- */
function fpiTotal(e, s) { let t = 0, c = 0; for (let i = 1; i <= 6; i++) { const v = getP(e, `bio.fpi_${s}_${i}`); if (v !== '' && v != null) { t += +v; c++; } } return c ? t : null; }
function fpiLabel(t) { if (t == null) return '—'; if (t >= 10) return 'Muy pronado'; if (t >= 6) return 'Pronado'; if (t >= 0) return 'Neutro (0 a +5)'; if (t >= -4) return 'Supinado'; return 'Muy supinado'; }
function itbLabel(v) { v = parseFloat(v); if (isNaN(v)) return ''; if (v > 1.3) return 'No compresible (calcificación) → TBI'; if (v >= 0.9) return 'Normal'; if (v >= 0.7) return 'EAP leve'; if (v >= 0.4) return 'EAP moderada'; return 'EAP severa / isquemia crítica'; }
function imc(p) { const w = +getP(p, 'ant.peso'), h = +getP(p, 'ant.talla') / 100; return w && h ? (w / (h * h)).toFixed(1) : ''; }

function riskIWGDF(p, e) {
  if (!e) return null;
  const sides = ['d', 'i'];
  const lops = sides.some(s => (+getP(e, `neuro.mono_${s}`) > 0) || getP(e, `neuro.diap_${s}`) === 'Alterado' || getP(e, `neuro.ipswich_${s}`) === 'Alterado');
  const pad = sides.some(s => ['Disminuido', 'Ausente'].includes(getP(e, `vasc.pedio_${s}`)) && ['Disminuido', 'Ausente'].includes(getP(e, `vasc.tibial_${s}`)))
    || sides.some(s => { const v = parseFloat(getP(e, `vasc.itb_${s}`)); return !isNaN(v) && (v < 0.9 || v > 1.3); }) || !!getP(p, 'ant.eap');
  const def = sides.some(s => +getP(e, `bio.manchester_${s}`) >= 2 || (getP(e, `bio.dedos_${s}`) || []).length || getP(e, `bio.rigidus_${s}`)) || !!getP(e, 'bio.charcot') || !!getP(e, 'bio.prominencias');
  const hist = !!(getP(p, 'ant.ulceraPrevia') || getP(p, 'ant.amputacion') || getP(p, 'ant.erc'));
  let cat = 0; if (lops || pad) cat = 1; if ((lops && pad) || (lops && def) || (pad && def)) cat = 2; if ((lops || pad) && hist) cat = 3;
  const freq = ['una vez al año', 'cada 6–12 meses', 'cada 3–6 meses', 'cada 1–3 meses'][cat];
  const label = ['0 – Muy bajo', '1 – Bajo', '2 – Moderado', '3 – Alto'][cat];
  return { cat, label, freq, lops, pad, def, hist };
}
function patientFlags(p) {
  const a = p.ant || {}, f = [];
  if (a.diabetes) f.push(['danger', `Diabetes${a.dmTipo ? ' ' + a.dmTipo : ''}`]);
  if (a.anticoag) f.push(['danger', 'Anticoagulado/antiagregado']);
  if (a.eap) f.push(['danger', 'EAP']);
  if (a.inmuno) f.push(['danger', 'Inmunosupresión']);
  if (a.erc) f.push(['danger', 'ERC / diálisis']);
  if (a.ulceraPrevia) f.push(['danger', 'Úlcera previa']);
  if (a.amputacion) f.push(['danger', 'Amputación previa']);
  if (a.alergias) f.push(['warn', 'Alergias: ' + a.alergias]);
  if (a.embarazo) f.push(['warn', 'Embarazo']);
  if (a.hta) f.push(['warn', 'HTA']);
  if (a.tabaco) f.push(['warn', 'Tabaquismo']);
  if (a.ar) f.push(['warn', 'Artritis reumatoide']);
  return f;
}
const flagsHtml = p => patientFlags(p).map(([c, t]) => `<span class="badge ${c}">${esc(t)}</span>`).join('');

/* Advertencias específicas del paciente al sugerir tratamientos */
function patientCautions(p) {
  const a = p.ant || {}, w = [];
  if (a.diabetes || a.eap) w.push('Diabetes/EAP: evitar queratolíticos fuertes (ácido salicílico concentrado, callicidas), no usar cortes agresivos; cualquier lesión es potencialmente grave (IWGDF).');
  if (a.anticoag) w.push('Anticoagulado/antiagregado: precaución con procedimientos cruentos (enucleación, espiculotomía, matricectomía): mayor sangrado.');
  if (a.eap) w.push('EAP: NO aplicar compresión sin ITB ≥0.8; cicatrización retardada.');
  if (a.inmuno) w.push('Inmunosupresión: mayor riesgo de infección; umbral bajo para derivar.');
  if (a.erc) w.push('ERC: ajustar fármacos sistémicos (los decide el médico).');
  if (a.embarazo) w.push('Embarazo: evitar antifúngicos orales y retinoides; consultar con médico antes de cualquier fármaco.');
  if (a.alergias) w.push('Alergias registradas: ' + a.alergias);
  if (age(p.nacimiento) !== '' && age(p.nacimiento) < 12) w.push('Paciente pediátrico: ajustar dosis y concentraciones.');
  return w;
}

/* ---------------- importación (respaldos y datos de la versión anterior) ---------------- */
// Los respaldos de la versión anterior usaban otros identificadores. Se convierten a IDs de 15
// caracteres de forma determinista (mismo ID viejo → mismo ID nuevo), así importar dos veces no duplica.
function legacyId(old) {
  const h = (str, seed) => { let a = 0xdeadbeef ^ seed, b = 0x41c6ce57 ^ seed;
    for (let i = 0; i < str.length; i++) { const c = str.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
    a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
    b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
    return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36); };
  const k = Auth.user.id + ':' + old;
  return (h(k, 1) + h(k, 2) + h(k, 3)).replace(/[^a-z0-9]/g, '').padEnd(15, '0').slice(0, 15);
}
async function importRecords(data, onProgress = () => {}) {
  const fix = id => (!id || PB_ID.test(id)) ? id : legacyId(id);
  let n = 0, err = 0;
  for (const s of STORES) for (const r0 of data[s] || []) {
    const r = { ...r0 };
    if (s === 'settings') { if (r.id !== 'cfg' && r.id !== cfgId()) continue; r.id = cfgId(); delete r.apiKey; delete r.model; }
    else { r.id = fix(r.id); if (r.patientId) r.patientId = fix(r.patientId); if (r.visitId) r.visitId = fix(r.visitId); if (Array.isArray(r.fotos)) r.fotos = r.fotos.map(fix); delete r.ai; }
    try { await DB.put(s, r); n++; } catch { err++; }
    onProgress(n);
  }
  return { n, err };
}
// Datos guardados en este navegador por la versión anterior (sin cuentas).
async function legacyData() {
  try {
    if (!indexedDB.databases || !(await indexedDB.databases()).some(d => d.name === 'podoscan')) return null;
    const db = await new Promise((res, rej) => { const r = indexedDB.open('podoscan'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const data = { app: 'PodoScan' };
    for (const s of STORES) if (db.objectStoreNames.contains(s))
      data[s] = await new Promise(res => { const q = db.transaction(s).objectStore(s).getAll(); q.onsuccess = () => res(q.result); q.onerror = () => res([]); });
    db.close();
    return data.patients?.length ? data : null;
  } catch { return null; }
}
async function legacyBanner() {
  const key = 'legacyDone_' + Auth.user.id;
  if (localStorage.getItem(key)) return;
  const data = await legacyData(); const el = $('#legacy');
  if (!data || !el) return;
  el.innerHTML = `<div class="alert warn">Este equipo tiene <b>${data.patients.length} paciente(s)</b> guardados con la versión anterior de PodoScan (sin cuenta).
    <div class="row" style="margin-top:8px"><button class="primary" id="lgYes">Pasarlos a mi cuenta</button><button id="lgNo">No, ignorar</button></div></div>`;
  $('#lgNo').onclick = () => { localStorage.setItem(key, '1'); el.innerHTML = ''; };
  $('#lgYes').onclick = async () => {
    $('#lgYes').disabled = true;
    const { n, err } = await importRecords(data, k => $('#lgYes').textContent = `Copiando… ${k}`);
    if (!err) localStorage.setItem(key, '1');
    alert(`Se copiaron ${n} registros a tu cuenta${err ? ` (${err} con error; puedes reintentar)` : ''}.`); route();
  };
}

/* ---------------- router ---------------- */
const app = () => $('#app');
async function route() {
  if (!Auth.token) return viewLogin();
  document.body.classList.remove('logged-out');
  const u = Auth.user; $('#who').textContent = u?.name || u?.email || '';
  const parts = location.hash.replace(/^#\/?/, '').split('?')[0].split('/').filter(Boolean);
  $$('#nav a').forEach(a => a.classList.toggle('active', (a.dataset.r || '') === (parts[0] === 'p' || parts[0] === 'nuevo' ? '' : parts[0] || '')));
  window.scrollTo(0, 0);
  try {
    if (!parts.length) return await viewList();
    if (parts[0] === 'nuevo') return await viewPatientForm(null);
    if (parts[0] === 'p') return await viewPatient(parts[1], parts[2] || 'resumen', location.hash.includes('?') && parts[3] ? parts[3] : parts[3]);
    if (parts[0] === 'agenda') return await viewAgenda();
    if (parts[0] === 'conocimiento') return viewKB(parts[1]);
    if (parts[0] === 'asistente') return viewAsistente();
    if (parts[0] === 'ajustes') return await viewSettings();
    await viewList();
  } catch (e) { console.error(e); app().innerHTML = `<div class="alert danger">${esc(e.message)}</div><button onclick="route()">Reintentar</button>`; }
}
window.addEventListener('hashchange', route);

/* ---------------- lista de pacientes ---------------- */
async function viewList() {
  const [pts, visits] = await Promise.all([DB.all('patients'), DB.all('visits')]);
  const last = {}; visits.forEach(v => { if (!last[v.patientId] || v.fecha > last[v.patientId].fecha) last[v.patientId] = v; });
  pts.sort((a, b) => (a.nombre || '').localeCompare(b.nombre || ''));
  const t = today();
  const due = Object.values(last).filter(v => v.proximo && v.proximo <= t).length;
  const cfg = await getCfg();
  const daysNoBackup = cfg.lastBackup ? Math.floor((Date.now() - new Date(cfg.lastBackup)) / 864e5) : null;
  const backupWarn = pts.length && (daysNoBackup === null || daysNoBackup >= 30);
  app().innerHTML = `
    <div class="row between"><div><h1>Pacientes</h1><div class="muted">${pts.length} fichas · ${visits.length} sesiones registradas</div></div>
      <a class="btn primary" href="#/nuevo">+ Nuevo paciente</a></div>
    <div id="legacy"></div>
    ${due ? `<div class="alert warn">Hay ${due} paciente(s) con control vencido o para hoy. <a href="#/agenda">Ver controles</a></div>` : ''}
    ${backupWarn ? `<div class="alert warn">${daysNoBackup === null ? 'Aún no has hecho ningún respaldo.' : `Tu último respaldo fue hace ${daysNoBackup} días.`} Tus fichas están en el servidor; conviene descargar además una copia propia. <a href="#/ajustes">Descargar respaldo</a></div>` : ''}
    <div class="card"><input id="q" placeholder="Buscar por nombre, RUT o teléfono…">
      <div class="plist" id="pl"></div>
      <table class="ptable" style="margin-top:10px"><thead><tr><th>Paciente</th><th>Edad</th><th>RUT</th><th>Alertas</th><th>Última sesión</th><th>Próximo control</th></tr></thead>
      <tbody id="tb"></tbody></table>
      ${pts.length ? '' : '<p class="muted">Aún no hay pacientes. Crea la primera ficha con “+ Nuevo paciente”.</p>'}
    </div>`;
  legacyBanner();
  const draw = q => {
    q = (q || '').toLowerCase();
    $('#tb').innerHTML = pts.filter(p => !q || [p.nombre, p.rut, p.telefono].join(' ').toLowerCase().includes(q)).map(p => {
      const lv = last[p.id];
      const late = lv?.proximo && lv.proximo <= t;
      return `<tr class="click" data-id="${p.id}"><td><b>${esc(p.nombre)}</b></td><td>${age(p.nacimiento)}</td><td>${esc(p.rut)}</td><td>${flagsHtml(p)}</td>
        <td>${lv ? fmt(lv.fecha) : '—'}</td><td>${lv?.proximo ? `<span class="badge ${late ? 'warn' : ''}">${fmt(lv.proximo)}</span>` : '—'}</td></tr>`;
    }).join('');
    $$('#tb tr').forEach(r => r.onclick = () => location.hash = `#/p/${r.dataset.id}`);
    $('#pl').innerHTML = pts.filter(p => !q || [p.nombre, p.rut, p.telefono].join(' ').toLowerCase().includes(q)).map(p => {
      const lv = last[p.id], late = lv?.proximo && lv.proximo <= t;
      return `<a class="pcard" href="#/p/${p.id}"><b>${esc(p.nombre)}</b> <span class="muted small">${age(p.nacimiento) !== '' ? age(p.nacimiento) + ' años' : ''}</span>
        <div>${flagsHtml(p)}</div><div class="small muted">Última: ${lv ? fmt(lv.fecha) : '—'} · Próximo: ${lv?.proximo ? `<span class="badge ${late ? 'warn' : ''}">${fmt(lv.proximo)}</span>` : '—'}</div></a>`;
    }).join('');
  };
  draw(''); $('#q').oninput = e => draw(e.target.value);
}

/* ---------------- ficha del paciente (datos + antecedentes) ---------------- */
function patientFormHtml() {
  return `
  <div class="card"><h2 style="margin-top:0">Identificación</h2>
    <div class="grid g3">${F.t('Nombre completo *', 'nombre', 'required')}${F.t('RUT', 'rut')}${F.d('Fecha de nacimiento', 'nacimiento')}
    ${F.s('Sexo', 'sexo', ['', 'Femenino', 'Masculino', 'Otro'])}${F.t('Teléfono', 'telefono', 'type="tel"')}${F.t('Email', 'email', 'type="email"')}
    ${F.t('Dirección', 'direccion')}${F.t('Ocupación', 'ocupacion')}${F.s('Previsión', 'prevision', ['', 'FONASA', 'ISAPRE', 'Particular', 'Otra'])}
    ${F.t('Contacto de emergencia', 'contacto')}${F.t('Derivado por', 'derivadoPor')}${F.d('Fecha de ingreso', 'ingreso')}</div>
    ${F.ta('Motivo de consulta', 'motivo')}
  </div>
  <div class="card"><h2 style="margin-top:0">Antecedentes mórbidos</h2>
    <div class="checks">${F.c('ant.diabetes', 'Diabetes')}${F.c('ant.hta', 'Hipertensión')}${F.c('ant.eap', 'Enf. arterial periférica')}${F.c('ant.ivc', 'Insuf. venosa / várices')}
    ${F.c('ant.erc', 'ERC / diálisis')}${F.c('ant.ar', 'Artritis reumatoide')}${F.c('ant.gota', 'Gota')}${F.c('ant.psoriasis', 'Psoriasis')}${F.c('ant.tiroides', 'Patología tiroidea')}
    ${F.c('ant.inmuno', 'Inmunosupresión (corticoides, QMT, VIH, trasplante)')}${F.c('ant.anticoag', 'Anticoagulantes / antiagregantes')}${F.c('ant.neuroOtra', 'Neuropatía no diabética')}
    ${F.c('ant.ulceraPrevia', 'Úlcera previa en pie')}${F.c('ant.amputacion', 'Amputación previa')}${F.c('ant.tabaco', 'Tabaquismo')}${F.c('ant.alcohol', 'Consumo de alcohol')}${F.c('ant.embarazo', 'Embarazo')}</div>
    <div class="grid g4" style="margin-top:10px">${F.s('Tipo de diabetes', 'ant.dmTipo', ['', 'Tipo 1', 'Tipo 2', 'Gestacional', 'Otra'])}${F.n('Años de diabetes', 'ant.dmAnios')}${F.n('Última HbA1c (%)', 'ant.hba1c')}
    ${F.s('Tratamiento DM', 'ant.dmTto', ['', 'Dieta', 'Hipoglicemiantes orales', 'Insulina', 'Mixto'])}${F.n('Peso (kg)', 'ant.peso')}${F.n('Talla (cm)', 'ant.talla')}${F.s('N° calzado', 'ant.calzadoNum', ['', ...Array.from({ length: 22 }, (_, i) => String(28 + i))])}</div>
    <div class="grid g2" style="margin-top:10px">${F.ta('Medicamentos actuales', 'ant.medicamentos')}${F.t('Alergias (fármacos, látex, yodo, adhesivos)', 'ant.alergias')}
    ${F.ta('Cirugías / traumatismos previos (pie y extremidad)', 'ant.cirugias')}${F.ta('Otros antecedentes / familiares', 'ant.otros')}</div>
  </div>
  <div class="card"><h2 style="margin-top:0">Hábitos y calzado</h2>
    <div class="grid g3">${F.s('Actividad física', 'hab.actividad', ['', 'Sedentario', 'Leve', 'Moderada', 'Intensa / deportista'])}${F.t('Deporte(s)', 'hab.deporte')}
    ${F.s('Horas de pie al día', 'hab.horasPie', ['', '<2', '2–4', '4–8', '>8'])}${F.t('Calzado habitual', 'hab.calzado')}${F.t('Calzado laboral', 'hab.calzadoLaboral')}
    ${F.s('Higiene / autocuidado', 'hab.autocuidado', ['', 'Adecuado', 'Regular', 'Deficiente', 'Dependiente de terceros'])}</div>
    <div class="checks" style="margin-top:8px">${F.c('hab.plantillas', 'Usa plantillas')}${F.c('hab.descalzo', 'Camina descalzo')}${F.c('hab.autoCorte', 'Se corta las uñas solo/a')}${F.c('hab.visionReducida', 'Visión reducida')}</div>
  </div>
  <div class="card"><h2 style="margin-top:0">Consentimientos</h2>
    <div class="checks">${F.c('cons.datos', 'Consiente registro de datos clínicos y fotografías (Ley 20.584 / 19.628)')}</div>
    <div class="grid g3" style="margin-top:8px">${F.d('Fecha consentimiento', 'cons.fecha')}</div>
  </div>`;
}
async function viewPatientForm(id) {
  const p = id ? await DB.get('patients', id) : { ingreso: today() };
  app().innerHTML = `<h1>${id ? 'Editar ficha' : 'Nuevo paciente'}</h1><form id="pf">${patientFormHtml()}
    <div class="row no-print"><button class="primary" type="submit">Guardar ficha</button><a class="btn" href="${id ? `#/p/${id}` : '#/'}">Cancelar</a>
    ${id ? '<button type="button" class="danger" id="delP" style="margin-left:auto">Eliminar paciente</button>' : ''}</div></form>`;
  const f = $('#pf'); fillForm(f, p);
  f.onsubmit = async e => {
    e.preventDefault();
    const d = { ...p, ...readForm(f), id: p.id || uid(), actualizado: new Date().toISOString() };
    if (!d.nombre.trim()) return toast('El nombre es obligatorio');
    await DB.put('patients', d); toast('Ficha guardada'); location.hash = `#/p/${d.id}`;
  };
  if (id) $('#delP').onclick = async () => {
    const ok = await confirmDanger({ title: 'Eliminar paciente', word: 'ELIMINAR', button: 'Eliminar definitivamente',
      body: `Se eliminará a <b>${esc(p.nombre || 'este paciente')}</b> con todas sus evaluaciones, sesiones, fotos y derivaciones. No se puede deshacer.` });
    if (!ok) return;
    const btn = $('#delP'); btn.disabled = true; btn.textContent = 'Eliminando…';
    try {
      for (const s of ['evaluations', 'visits', 'photos', 'referrals']) for (const r of await DB.byPatient(s, id)) await DB.del(s, r.id);
      await DB.del('patients', id); toast('Paciente eliminado'); location.hash = '#/';
    } catch (e) { btn.disabled = false; btn.textContent = 'Eliminar paciente'; alert('No se pudo eliminar: ' + e.message); }
  };
}

/* ---------------- vista paciente con pestañas ---------------- */
const TABS = [['resumen', 'Resumen y avances'], ['ficha', 'Ficha / antecedentes'], ['evaluacion', 'Evaluación integral'], ['sesiones', 'Sesiones'], ['fotos', 'Fotos'], ['derivaciones', 'Derivaciones'], ['informe', 'Informe']];
async function viewPatient(id, tab, sub) {
  const p = await DB.get('patients', id);
  if (!p) { app().innerHTML = '<div class="alert danger">Paciente no encontrado.</div>'; return; }
  if (tab === 'ficha') return viewPatientForm(id);
  app().innerHTML = `
    <div class="row between"><div><h1>${esc(p.nombre)}</h1>
      <div class="muted">${[age(p.nacimiento) !== '' ? age(p.nacimiento) + ' años' : '', p.sexo, p.rut, p.telefono].filter(Boolean).map(esc).join(' · ')}</div>
      <div style="margin-top:4px">${flagsHtml(p)}</div></div>
      <a class="btn no-print" href="#/">← Pacientes</a></div>
    <div class="tabs">${TABS.map(([k, t]) => `<a href="#/p/${id}/${k}" class="${k === tab ? 'active' : ''}">${t}</a>`).join('')}</div>
    <div id="tab"></div>`;
  const el = $('#tab');
  ({ resumen: tabResumen, evaluacion: tabEval, sesiones: tabSesiones, fotos: tabFotos, derivaciones: tabDeriv, informe: tabInforme }[tab] || tabResumen)(p, el, sub);
}

/* ---- Resumen y avances ---- */
function sparkline(points, label, unit = '', invertGood = true) {
  if (points.length < 2) return `<div class="muted small">${label}: se necesitan al menos 2 registros para graficar.</div>`;
  const W = 520, H = 140, P = 28, xs = points.map((_, i) => P + i * (W - 2 * P) / (points.length - 1));
  const vals = points.map(p => p.v), max = Math.max(...vals, 1), min = Math.min(...vals, 0);
  const y = v => H - P - (v - min) / ((max - min) || 1) * (H - 2 * P);
  const path = points.map((p, i) => `${i ? 'L' : 'M'}${xs[i]},${y(p.v)}`).join(' ');
  const first = vals[0], lastv = vals.at(-1), delta = lastv - first;
  const good = invertGood ? delta < 0 : delta > 0;
  return `<div><b>${label}</b> <span class="badge ${delta === 0 ? '' : good ? 'ok' : 'danger'}">${first}${unit} → ${lastv}${unit} (${delta > 0 ? '+' : ''}${+delta.toFixed(2)}${unit})</span>
    <svg viewBox="0 0 ${W} ${H}" style="width:100%;max-width:560px;display:block">
      <path d="${path}" fill="none" stroke="#0f7c80" stroke-width="2.5"/>
      ${points.map((p, i) => `<circle cx="${xs[i]}" cy="${y(p.v)}" r="4" fill="#0f7c80"><title>${fmt(p.d)}: ${p.v}${unit}</title></circle>
      <text x="${xs[i]}" y="${H - 6}" font-size="10" text-anchor="middle" fill="#62717c">${fmt(p.d).slice(0, 5)}</text>
      <text x="${xs[i]}" y="${y(p.v) - 8}" font-size="10" text-anchor="middle" fill="#1d2a33">${p.v}</text>`).join('')}
    </svg></div>`;
}
async function tabResumen(p, el) {
  const [evs, vis, nPhotos, refs] = await Promise.all([DB.byPatient('evaluations', p.id), DB.byPatient('visits', p.id), DB.count('photos', p.id), DB.byPatient('referrals', p.id)]);
  evs.sort(byDateDesc); vis.sort(byDateDesc); refs.sort(byDateDesc);
  const ev = evs[0], risk = riskIWGDF(p, ev);
  const asc = [...vis].reverse();
  const eva = asc.filter(v => v.eva !== '' && v.eva != null).map(v => ({ d: v.fecha, v: +v.eva }));
  const area = asc.filter(v => +v.lesLargo && +v.lesAncho).map(v => ({ d: v.fecha, v: +(v.lesLargo * v.lesAncho).toFixed(2) }));
  const diags = {}; vis.forEach(v => (v.diags || []).forEach(d => { diags[d] = diags[d] || v.fecha; }));
  const pendRefs = refs.filter(r => r.estado !== 'Respondida' && r.estado !== 'Cerrada');
  const items = [
    ...vis.map(v => ({ f: v.fecha, h: `<b>Sesión</b> · ${esc(v.motivo || '')} ${v.evolucion ? `<span class="badge ${v.evolucion === 'Mejor' ? 'ok' : v.evolucion === 'Peor' ? 'danger' : ''}">${v.evolucion}</span>` : ''}<br><span class="small muted">${(v.diags || []).map(diagName).map(esc).join(', ')}</span>`, href: `#/p/${p.id}/sesiones/${v.id}` })),
    ...evs.map(e => ({ f: e.fecha, h: `<b>Evaluación integral</b>`, href: `#/p/${p.id}/evaluacion/${e.id}` })),
    ...refs.map(r => ({ f: r.fecha, h: `<b>Derivación</b> a ${esc(r.especialidad)} <span class="badge ${r.urgencia === 'Urgente' ? 'danger' : 'warn'}">${esc(r.urgencia)}</span> · ${esc(r.estado || 'Enviada')}`, href: `#/p/${p.id}/derivaciones/${r.id}` })),
  ].sort((a, b) => (b.f || '').localeCompare(a.f || ''));
  el.innerHTML = `
    ${!p.cons?.datos ? '<div class="alert warn">Falta registrar el consentimiento informado del paciente (pestaña Ficha).</div>' : ''}
    <div class="grid g4">
      <div class="card"><div class="muted small">Sesiones</div><div class="stat">${vis.length}</div></div>
      <div class="card"><div class="muted small">Fotos</div><div class="stat">${nPhotos}</div></div>
      <div class="card"><div class="muted small">Próximo control</div><div class="stat" style="font-size:20px">${fmt(vis[0]?.proximo)}</div></div>
      <div class="card"><div class="muted small">Riesgo IWGDF ${p.ant?.diabetes ? '' : '(ref.)'}</div><div class="stat" style="font-size:20px">${risk ? risk.label : '—'}</div>${risk ? `<div class="small muted">Control ${risk.freq}</div>` : '<div class="small muted">Requiere evaluación</div>'}</div>
    </div>
    ${pendRefs.length ? `<div class="alert warn">Derivaciones pendientes de respuesta: ${pendRefs.map(r => esc(r.especialidad)).join(', ')}</div>` : ''}
    <div class="grid g2">
      <div class="card"><h2 style="margin-top:0">Evolución</h2>${sparkline(eva, 'Dolor (EVA 0–10)')}<div style="height:10px"></div>${sparkline(area, 'Área de lesión', ' cm²')}</div>
      <div class="card"><h2 style="margin-top:0">Diagnósticos registrados</h2>
        ${Object.keys(diags).length ? Object.entries(diags).map(([d, f]) => `<div>${kbById(d) ? `<a href="#/conocimiento/${d}">${esc(diagName(d))}</a>` : esc(diagName(d))} <span class="small muted">(último: ${fmt(f)})</span></div>`).join('') : '<p class="muted">Sin diagnósticos aún.</p>'}
        ${ev ? `<h3>Última evaluación (${fmt(ev.fecha)})</h3>${evalSummary(p, ev)}` : `<p><a class="btn" href="#/p/${p.id}/evaluacion/nueva">+ Realizar evaluación integral</a></p>`}
      </div>
    </div>
    <div class="card"><div class="row between"><h2 style="margin:0">Historial</h2>
      <div class="row"><a class="btn primary" href="#/p/${p.id}/sesiones/nueva">+ Nueva sesión</a><a class="btn" href="#/p/${p.id}/fotos">+ Foto</a></div></div>
      <div class="timeline" style="margin-top:12px">${items.map(i => `<div class="ev"><div class="small muted">${fmt(i.f)}</div><a href="${i.href}" style="color:inherit;text-decoration:none">${i.h}</a></div>`).join('') || '<p class="muted">Sin registros.</p>'}</div>
    </div>`;
}
function evalSummary(p, e) {
  const r = riskIWGDF(p, e), out = [];
  SIDES.forEach(([s, t]) => {
    const fp = fpiTotal(e, s), itb = getP(e, `vasc.itb_${s}`);
    out.push(`<div class="small"><b>${t}:</b> ${[
      getP(e, `bio.tipo_${s}`) && `Pie ${getP(e, `bio.tipo_${s}`).toLowerCase()}`,
      fp != null && `FPI-6 ${fp > 0 ? '+' : ''}${fp} (${fpiLabel(fp)})`,
      getP(e, `bio.manchester_${s}`) && +getP(e, `bio.manchester_${s}`) > 0 && `HAV Manchester ${getP(e, `bio.manchester_${s}`)}`,
      itb && `ITB ${itb} (${itbLabel(itb)})`,
      (getP(e, `bio.dedos_${s}`) || []).length && 'Dedos: ' + getP(e, `bio.dedos_${s}`).join(', '),
      getP(e, `bio.rigidus_${s}`) && 'Hallux limitus/rigidus',
      +getP(e, `neuro.mono_${s}`) > 0 &&`Monofilamento: ${getP(e, `neuro.mono_${s}`)} sitio(s) no percibidos`,
      (getP(e, `derm.unas_${s}`) || []).length && 'Uñas: ' + getP(e, `derm.unas_${s}`).join(', '),
      (getP(e, `derm.lesiones_${s}`) || []).length && 'Piel: ' + getP(e, `derm.lesiones_${s}`).join(', '),
    ].filter(Boolean).map(esc).join(' · ') || 'sin hallazgos registrados'}</div>`);
  });
  if (r) out.push(`<div class="small"><b>Riesgo IWGDF:</b> ${r.label} — LOPS ${r.lops ? 'sí' : 'no'}, EAP ${r.pad ? 'sí' : 'no'}, deformidad ${r.def ? 'sí' : 'no'}, antecedente úlcera/amputación/ERC ${r.hist ? 'sí' : 'no'}. Control ${r.freq}.</div>`);
  return out.join('');
}

/* ---- Evaluación integral ---- */
function evalFormHtml() {
  const fpiItems = ['Palpación cabeza del astrágalo', 'Curvatura supra e inframaleolar lateral', 'Posición del calcáneo (inversión/eversión)', 'Prominencia región talonavicular', 'Congruencia del arco longitudinal medial', 'Abducción/aducción antepié/retropié'];
  return `
  <div class="card"><div class="grid g4">${F.d('Fecha', 'fecha')}${F.n('Dolor EVA (0–10)', 'eva', 'min="0" max="10"')}${F.t('Motivo / contexto', 'contexto')}</div></div>
  <h2>1. Dermatológica y ungueal</h2>
  ${perFoot(s => `
    ${F.s('Estado de la piel', `derm.piel_${s}`, ['', 'Normal', 'Xerosis', 'Hiperhidrosis', 'Maceración', 'Atrófica / brillante', 'Edematosa'])}
    <label style="margin-top:8px">Lesiones cutáneas</label>${F.m(`derm.lesiones_${s}`, ['Hiperqueratosis', 'Heloma duro', 'Heloma blando', 'Heloma miliar', 'Fisuras', 'Tinea', 'Verruga', 'Ampolla', 'Úlcera', 'Lesión pigmentada', 'Eritema / calor', 'Hemorragia intracallosa'])}
    <label style="margin-top:8px">Uñas</label>${F.m(`derm.unas_${s}`, ['Onicomicosis', 'Onicocriptosis', 'Onicogrifosis', 'Onicólisis', 'Uña involuta / pinza', 'Distrofia traumática', 'Hematoma subungueal', 'Paroniquia', 'Pigmentación', 'Onicofosis'])}
    <label style="margin-top:8px">Zonas afectadas</label>${F.m(`derm.zonas_${s}`, ZONAS)}`)}
  ${F.ta('Observaciones dermatológicas', 'derm.obs')}
  <h2>2. Vascular</h2>
  ${perFoot(s => `<div class="grid g2">
    ${F.s('Pulso pedio', `vasc.pedio_${s}`, PULSO)}${F.s('Pulso tibial posterior', `vasc.tibial_${s}`, PULSO)}
    ${F.n('Llenado capilar (seg)', `vasc.llenado_${s}`)}${F.s('Temperatura', `vasc.temp_${s}`, ['', 'Normal', 'Fría', 'Caliente'])}
    ${F.s('Edema', `vasc.edema_${s}`, ['', 'No', 'Leve (+)', 'Moderado (++)', 'Severo (+++)'])}
    <div>${F.n('ITB (índice tobillo-brazo)', `vasc.itb_${s}`)}<div class="small muted" data-itb="${s}"></div></div>
    ${F.n('TBI (dedo-brazo)', `vasc.tbi_${s}`)}${F.n('Temperatura medida (°C)', `vasc.tempC_${s}`)}</div>`)}
  <div class="card"><div class="checks">${F.c('vasc.varices', 'Várices / insuficiencia venosa')}${F.c('vasc.claudicacion', 'Claudicación intermitente')}${F.c('vasc.dolorReposo', 'Dolor en reposo')}${F.c('vasc.vello', 'Ausencia de vello / piel atrófica')}${F.c('vasc.rubor', 'Rubor declive / palidez a la elevación')}</div>
  <div class="small muted" id="tempDiff"></div></div>
  <h2>3. Neurológica (sensibilidad)</h2>
  ${perFoot(s => `<div class="grid g2">
    ${F.n('Monofilamento 10 g: sitios NO percibidos', `neuro.mono_${s}`, 'min="0" max="10"')}${F.s('Diapasón 128 Hz', `neuro.diap_${s}`, ['', 'Normal', 'Alterado'])}
    ${F.s('Ipswich Touch Test', `neuro.ipswich_${s}`, ['', 'Normal', 'Alterado'])}${F.s('Sensibilidad térmica', `neuro.termica_${s}`, ['', 'Normal', 'Disminuida', 'Ausente'])}
    ${F.s('Sensibilidad dolorosa (pinchazo)', `neuro.dolorosa_${s}`, ['', 'Normal', 'Disminuida', 'Ausente'])}${F.s('Reflejo aquíleo', `neuro.aquileo_${s}`, ['', 'Normal', 'Disminuido', 'Ausente'])}</div>`)}
  <div class="card"><div class="checks">${F.c('neuro.parestesias', 'Parestesias / hormigueo')}${F.c('neuro.ardor', 'Ardor / dolor neuropático')}${F.c('neuro.calambres', 'Calambres nocturnos')}${F.c('neuro.tinelTarso', 'Tinel tarsiano +')}${F.c('neuro.mulder', 'Signo de Mulder +')}</div>
  <div class="small muted">IWGDF: LOPS = no percibe monofilamento en ≥1 sitio (o diapasón / Ipswich alterado).</div></div>
  <h2>4. Biomecánica y estructura ósea</h2>
  ${perFoot(s => `<div class="grid g2">
    ${F.s('Tipo de pie (huella/arco)', `bio.tipo_${s}`, ['', 'Normal', 'Plano', 'Cavo'])}${F.s('Flexibilidad', `bio.flex_${s}`, ['', 'Flexible (Jack +)', 'Rígido'])}
    ${F.s('Retropié', `bio.retropie_${s}`, ['', 'Neutro', 'Valgo', 'Varo'])}${F.s('Hallux valgus (Manchester)', `bio.manchester_${s}`, [['', ''], ['0', '0 – Sin deformidad'], ['1', '1 – Leve'], ['2', '2 – Moderado'], ['3', '3 – Severo']])}
    ${F.n('Dorsiflexión tobillo, rodilla ext. (°)', `bio.dfTobillo_${s}`)}${F.n('Dorsiflexión 1ª MTF (°)', `bio.df1mtf_${s}`)}</div>
    <div style="margin-top:6px">${F.c(`bio.rigidus_${s}`, 'Hallux limitus / rigidus')}</div>
    <label style="margin-top:6px">Dedos menores</label>${F.m(`bio.dedos_${s}`, ['Garra', 'Martillo', 'Mazo', 'Supraducto', 'Infraducto', 'Juanete de sastre'])}
    <label style="margin-top:6px">FPI-6 (−2 a +2 por ítem)</label>
    <div class="grid g2">${fpiItems.map((t, i) => F.s(`${i + 1}. ${t}`, `bio.fpi_${s}_${i + 1}`, [['', ''], ['-2', '−2'], ['-1', '−1'], ['0', '0'], ['1', '+1'], ['2', '+2']])).join('')}</div>
    <div class="score" data-fpi="${s}"></div>`)}
  <div class="card"><div class="grid g4">${F.n('Dismetría (mm)', 'bio.dismetria')}${F.s('Extremidad más larga', 'bio.largo', ['', 'Derecha', 'Izquierda'])}
    ${F.s('Rodillas', 'bio.rodillas', ['', 'Normales', 'Genu valgo', 'Genu varo', 'Genu recurvatum'])}${F.s('Desgaste del calzado', 'bio.desgaste', ['', 'Normal', 'Medial (pronación)', 'Lateral (supinación)', 'Asimétrico'])}</div>
    <div class="checks" style="margin-top:8px">${F.c('bio.charcot', 'Deformidad de Charcot')}${F.c('bio.prominencias', 'Prominencias óseas / otras deformidades')}${F.c('bio.windlass', 'Windlass test + (fascia plantar)')}${F.c('bio.equino', 'Equino (dorsiflexión <10°)')}</div>
    ${F.ta('Análisis de marcha y postura', 'bio.marcha')}${F.ta('Evaluación del calzado', 'bio.calzado')}</div>
  <h2>5. Impresión y plan</h2>
  <div class="card"><div id="riskBox"></div>${F.ta('Impresión diagnóstica', 'impresion')}${F.ta('Plan de tratamiento', 'plan')}</div>`;
}
async function tabEval(p, el, sub) {
  const evs = (await DB.byPatient('evaluations', p.id)).sort(byDateDesc);
  if (!sub) {
    el.innerHTML = `<div class="row between"><h2 style="margin:0">Evaluaciones integrales</h2><a class="btn primary" href="#/p/${p.id}/evaluacion/nueva">+ Nueva evaluación</a></div>
      <p class="muted small">Evaluación dermatológica, ungueal, vascular, neurológica y biomecánica. Repite periódicamente (según riesgo) para comparar la evolución.</p>
      ${evs.map(e => `<div class="card"><div class="row between"><b>${fmt(e.fecha)}</b><a class="btn" href="#/p/${p.id}/evaluacion/${e.id}">Abrir / editar</a></div>${evalSummary(p, e)}${e.impresion ? `<div class="small"><b>Impresión:</b> ${esc(e.impresion)}</div>` : ''}</div>`).join('') || '<p class="muted">Sin evaluaciones registradas.</p>'}`;
    return;
  }
  let e = sub === 'nueva' ? null : evs.find(x => x.id === sub);
  const base = e || (evs[0] ? { ...structuredClone(evs[0]), id: undefined, fecha: today(), eva: '', impresion: '', plan: '' } : { fecha: today() });
  el.innerHTML = `<form id="ef">${!e && evs[0] ? '<div class="alert info">Precargada con los datos de la evaluación anterior: actualiza lo que haya cambiado.</div>' : ''}${evalFormHtml()}
    <div class="row no-print"><button class="primary" type="submit">Guardar evaluación</button><a class="btn" href="#/p/${p.id}/evaluacion">Cancelar</a>
    ${e ? '<button type="button" class="danger" id="delE" style="margin-left:auto">Eliminar</button>' : ''}</div></form>`;
  const f = $('#ef'); fillForm(f, base);
  const live = () => {
    const d = readForm(f);
    SIDES.forEach(([s]) => {
      const t = fpiTotal(d, s); $(`[data-fpi="${s}"]`, f).textContent = t == null ? '' : `FPI-6 total: ${t > 0 ? '+' : ''}${t} → ${fpiLabel(t)}`;
      $(`[data-itb="${s}"]`, f).textContent = itbLabel(getP(d, `vasc.itb_${s}`));
    });
    const td = Math.abs((+getP(d, 'vasc.tempC_d') || 0) - (+getP(d, 'vasc.tempC_i') || 0));
    $('#tempDiff').innerHTML = getP(d, 'vasc.tempC_d') && getP(d, 'vasc.tempC_i') ? `Diferencia de temperatura: <b>${td.toFixed(1)} °C</b>${td > 2 ? ' <span class="badge danger">>2 °C: descartar Charcot agudo / inflamación / infección</span>' : ''}` : '';
    const r = riskIWGDF(p, d);
    $('#riskBox').innerHTML = `<div class="alert ${r.cat >= 2 ? 'danger' : r.cat === 1 ? 'warn' : 'info'}"><b>Riesgo de ulceración IWGDF 2023: ${r.label}</b> — control ${r.freq}.
      <span class="small">LOPS: ${r.lops ? 'sí' : 'no'} · EAP: ${r.pad ? 'sí' : 'no'} · Deformidad: ${r.def ? 'sí' : 'no'} · Úlcera/amputación/ERC: ${r.hist ? 'sí' : 'no'}${p.ant?.diabetes ? '' : ' · (Paciente sin diabetes registrada: usar como referencia)'}</span></div>`;
  };
  f.oninput = live; f.onchange = live; live();
  f.onsubmit = async ev => {
    ev.preventDefault();
    const d = { ...readForm(f), id: e?.id || uid(), patientId: p.id };
    await DB.put('evaluations', d); toast('Evaluación guardada'); location.hash = `#/p/${p.id}/evaluacion`;
  };
  if (e) $('#delE').onclick = async () => { if (confirm('¿Eliminar esta evaluación?')) { await DB.del('evaluations', e.id); location.hash = `#/p/${p.id}/evaluacion`; } };
}

/* ---- Sugerencias de tratamiento desde la base clínica ---- */
function protocolHtml(ids, p) {
  const ents = ids.map(kbById).filter(Boolean);
  if (!ents.length) return '<p class="muted">Selecciona al menos un diagnóstico de la base clínica.</p>';
  const cautions = patientCautions(p);
  const urgent = ents.filter(k => k.deriv?.urg === 'urgente');
  return `${cautions.length ? `<div class="alert danger"><b>Precauciones para este paciente:</b><ul>${cautions.map(c => `<li>${esc(c)}</li>`).join('')}</ul></div>` : ''}
    ${urgent.length ? `<div class="alert danger"><b>Derivación URGENTE sugerida:</b> ${urgent.map(k => esc(k.n) + ' → ' + esc(k.deriv.a)).join('; ')}</div>` : ''}
    ${ents.map(k => `<div class="card"><h3 style="margin-top:0">${esc(k.n)} ${k.cie ? `<span class="badge ok">CIE-10 ${esc(k.cie)}</span>` : ''}</h3>
      <b>Manejo podológico</b><ul>${k.trat.map(t => `<li>${esc(t)}</li>`).join('')}</ul>
      ${k.med.length ? `<b>Medicación a considerar</b><ul>${k.med.map(m => `<li>${m.t === 'Rx' ? '<span class="badge warn">Requiere indicación médica</span>' : '<span class="badge ok">Tópico / venta libre</span>'} <b>${esc(m.f)}</b> — ${esc(m.d)}</li>`).join('')}</ul>` : ''}
      <b>Derivación:</b> ${esc(k.deriv.a)} <span class="badge ${k.deriv.urg === 'urgente' ? 'danger' : k.deriv.urg === 'preferente' ? 'warn' : ''}">${esc(k.deriv.urg)}</span> — ${esc(k.deriv.cuando)}
      ${k.alarma.length ? `<div class="small" style="margin-top:6px"><b>Signos de alarma:</b> ${k.alarma.map(esc).join(' · ')}</div>` : ''}
      <div class="small muted" style="margin-top:6px"><b>Seguimiento:</b> ${esc(k.seg)}</div></div>`).join('')}
    <p class="small muted">Sugerencias de la base clínica de PodoScan (fuentes en “Base clínica”). Deben adaptarse al criterio profesional, competencias legales y protocolos locales.</p>`;
}
function protocolText(ids) {
  return ids.map(kbById).filter(Boolean).map(k => `${k.n}:\n- ${k.trat.slice(0, 4).join('\n- ')}`).join('\n\n');
}

/* ---- Sesiones ---- */
async function tabSesiones(p, el, sub) {
  const vis = (await DB.byPatient('visits', p.id)).sort(byDateDesc);
  if (!sub) {
    el.innerHTML = `<div class="row between"><h2 style="margin:0">Sesiones / atenciones</h2><a class="btn primary" href="#/p/${p.id}/sesiones/nueva">+ Nueva sesión</a></div>
      <table style="margin-top:10px"><thead><tr><th>Fecha</th><th>Motivo</th><th>Diagnósticos</th><th>EVA</th><th>Evolución</th><th>Próximo</th></tr></thead><tbody>
      ${vis.map(v => `<tr class="click" onclick="location.hash='#/p/${p.id}/sesiones/${v.id}'"><td>${fmt(v.fecha)}</td><td>${esc(v.motivo)}</td><td>${(v.diags || []).map(d => `<span class="badge">${esc(diagName(d))}</span>`).join('')}</td>
        <td>${esc(v.eva)}</td><td>${v.evolucion ? `<span class="badge ${v.evolucion === 'Mejor' ? 'ok' : v.evolucion === 'Peor' ? 'danger' : ''}">${v.evolucion}</span>` : ''}</td><td>${fmt(v.proximo)}</td></tr>`).join('')}</tbody></table>
      ${vis.length ? '' : '<p class="muted">Sin sesiones registradas.</p>'}`;
    return;
  }
  const v = sub === 'nueva' ? { fecha: today(), diags: [...(vis[0]?.diags || [])] } : vis.find(x => x.id === sub);
  if (!v) { el.innerHTML = '<p>Sesión no encontrada.</p>'; return; }
  const photos = v.id ? (await DB.byPatient('photos', p.id)).filter(f => f.visitId === v.id) : [];
  let diags = [...(v.diags || [])];
  el.innerHTML = `<form id="vf">
    <div class="card"><div class="grid g4">${F.d('Fecha', 'fecha')}${F.t('Motivo de la atención', 'motivo')}${F.n('Dolor EVA (0–10)', 'eva', 'min="0" max="10"')}
      <div><label>Evolución respecto a sesión anterior</label><select name="evolucion">${opts(['', 'Mejor', 'Igual', 'Peor', 'Primera atención'])}</select></div></div></div>
    <div class="card"><h3 style="margin-top:0">Hallazgos</h3>${F.ta('Hallazgos clínicos / examen', 'hallazgos')}
      <div class="grid g4">${F.s('Pie', 'pie', ['', 'Derecho', 'Izquierdo', 'Ambos'])}${F.s('Zona principal', 'zona', ['', ...ZONAS])}${F.n('Lesión: largo (cm)', 'lesLargo')}${F.n('Lesión: ancho (cm)', 'lesAncho')}</div>
      <div class="small muted">Registrar largo × ancho de úlceras, verrugas o heridas permite graficar el área en “Resumen y avances”.</div></div>
    <div class="card"><h3 style="margin-top:0">Diagnóstico(s)</h3>
      <div class="row"><input list="kbl" id="dIn" placeholder="Buscar en la base clínica o escribir uno libre…" style="flex:1"><button type="button" id="dAdd">Agregar</button></div>
      <datalist id="kbl">${KB.map(k => `<option value="${esc(k.n)}">`).join('')}</datalist>
      <div id="dChips" style="margin-top:8px"></div>
      <div class="row no-print" style="margin-top:8px"><button type="button" id="asis">🔎 Asistente por signos</button><button type="button" id="sug">💡 Sugerir tratamiento y derivación</button></div></div>
    <div class="card"><h3 style="margin-top:0">Procedimiento y tratamiento</h3>
      <label>Procedimientos realizados</label>${F.m('procs', KB_PROCEDIMIENTOS)}
      <div class="grid g2" style="margin-top:8px">${F.ta('Tratamiento realizado / indicado', 'tratamiento')}${F.ta('Medicación / productos indicados (tópicos) o sugeridos al médico', 'medicacion')}
      ${F.ta('Indicaciones al paciente (autocuidado, calzado, ejercicios)', 'indicaciones')}${F.ta('Notas internas', 'notas')}</div>
      <div class="grid g4">${F.d('Próximo control', 'proximo')}</div></div>
    ${v.id ? `<div class="card"><h3 style="margin-top:0">Fotos de esta sesión (${photos.length})</h3><div class="photos">${photos.map(ph => `<div class="photo"><img src="${ph.data}"><div class="cap">${esc(ph.zona || '')}</div></div>`).join('')}</div>
      <a class="btn" href="#/p/${p.id}/fotos" style="margin-top:8px">Agregar / analizar fotos</a></div>` : '<p class="muted small">Guarda la sesión para asociarle fotos.</p>'}
    <div class="row no-print"><button class="primary" type="submit">Guardar sesión</button><a class="btn" href="#/p/${p.id}/sesiones">Cancelar</a>
      ${v.id ? `<a class="btn" href="#/p/${p.id}/derivaciones/nueva?v=${v.id}">Derivar a otro profesional</a><button type="button" class="danger" id="delV" style="margin-left:auto">Eliminar</button>` : ''}</div></form>`;
  const f = $('#vf'); fillForm(f, v);
  const drawChips = () => { $('#dChips').innerHTML = diags.map((d, i) => `<span class="badge" style="font-size:13px">${esc(diagName(d))} <a href="#" data-rm="${i}" style="text-decoration:none">✕</a></span>`).join('') || '<span class="muted small">Sin diagnósticos.</span>'; $$('[data-rm]').forEach(a => a.onclick = e => { e.preventDefault(); diags.splice(+a.dataset.rm, 1); drawChips(); }); };
  drawChips();
  const add = () => { const t = $('#dIn').value.trim(); if (!t) return; const k = KB.find(k => k.n.toLowerCase() === t.toLowerCase()); const val = k ? k.id : 'txt:' + t; if (!diags.includes(val)) diags.push(val); $('#dIn').value = ''; drawChips(); };
  $('#dAdd').onclick = add; $('#dIn').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); add(); } };
  $('#asis').onclick = () => openAssistant(p, id => { if (!diags.includes(id)) diags.push(id); drawChips(); });
  $('#sug').onclick = () => {
    const m = modal(`<div class="row between"><h2 style="margin:0">Sugerencias para ${esc(p.nombre)}</h2><button data-close>Cerrar</button></div>${protocolHtml(diags, p)}
      <div class="row"><button class="primary" id="ins">Insertar manejo en “Tratamiento”</button><button data-close>Cerrar</button></div>`);
    $('#ins', m).onclick = () => { const ta = $('[name=tratamiento]', f); ta.value = (ta.value ? ta.value + '\n\n' : '') + protocolText(diags); m.remove(); };
  };
  f.onsubmit = async e => {
    e.preventDefault();
    const d = { ...v, ...readForm(f), diags, id: v.id || uid(), patientId: p.id };
    await DB.put('visits', d); toast('Sesión guardada'); location.hash = `#/p/${p.id}/sesiones/${d.id}`;
  };
  if (v.id) $('#delV').onclick = async () => { if (confirm('¿Eliminar esta sesión? (las fotos se conservan)')) { await DB.del('visits', v.id); location.hash = `#/p/${p.id}/sesiones`; } };
}

/* ---- Fotos y comparación ---- */
function compress(file, max = 1568, q = 0.85) {
  return new Promise((res, rej) => {
    const img = new Image(), url = URL.createObjectURL(file);
    img.onload = () => { let w = img.width, h = img.height; const k = Math.min(1, max / Math.max(w, h)); w = Math.round(w * k); h = Math.round(h * k); const c = document.createElement('canvas'); c.width = w; c.height = h; c.getContext('2d').drawImage(img, 0, 0, w, h); URL.revokeObjectURL(url); res(c.toDataURL('image/jpeg', q)); };
    img.onerror = () => rej(new Error('No se pudo leer la imagen (formato no soportado)'));
    img.src = url;
  });
}
async function tabFotos(p, el) {
  const [phs, vis] = await Promise.all([DB.byPatient('photos', p.id), DB.byPatient('visits', p.id)]);
  phs.sort(byDateDesc); vis.sort(byDateDesc);
  let sel = [];
  const zonas = [...new Set(phs.map(f => `${f.pie || ''} · ${f.zona || 'Sin zona'}`))];
  el.innerHTML = `
    <div class="card no-print"><h2 style="margin-top:0">Agregar fotografía</h2>
      <div class="grid g4">${F.d('Fecha', 'fecha')}${F.s('Pie', 'pie', ['', 'Derecho', 'Izquierdo', 'Ambos'])}${F.s('Zona', 'zona', ['', ...ZONAS])}
      <div><label>Asociar a sesión</label><select name="visitId"><option value="">—</option>${vis.map(v => `<option value="${v.id}">${fmt(v.fecha)} · ${esc(v.motivo || '')}</option>`).join('')}</select></div></div>
      ${F.t('Nota', 'nota', 'placeholder="Ej.: antes del tratamiento, vista plantar, con regla"')}
      <div class="row" style="margin-top:8px"><label class="btn primary" style="margin:0;color:#fff">📷 Tomar foto<input type="file" accept="image/*" capture="environment" id="cam" hidden></label>
        <label class="btn" style="margin:0;color:inherit">🖼️ Subir desde galería<input type="file" accept="image/*" multiple id="gal" hidden></label></div>
      <div class="small muted" style="margin-top:6px">Consejos: buena luz natural, fondo neutro, misma distancia y ángulo en cada control, incluir una regla o cinta métrica para medir avances.</div>
    </div>
    <div class="card"><div class="row between"><h2 style="margin:0">Galería y evolución</h2>
      <div class="row no-print"><select id="fz"><option value="">Todas las zonas</option>${zonas.map(z => `<option>${esc(z)}</option>`).join('')}</select>
      <button id="cmp" disabled>Comparar 2 seleccionadas</button></div></div>
      <div class="small muted no-print" style="margin:6px 0">Toca una foto para verla en grande. Marca la casilla de dos fotos para compararlas (antes / después).</div>
      <div class="photos" id="gallery"></div>${phs.length ? '' : '<p class="muted">Sin fotos.</p>'}</div>`;
  const form = el.querySelector('.card'); fillForm(form, { fecha: today(), visitId: vis[0]?.fecha === today() ? vis[0].id : '' });
  const upload = async files => {
    const meta = readForm(form); let ok = 0;
    toast('Subiendo foto(s)…');
    for (const file of files) {
      try { const data = await compress(file); await DB.put('photos', { id: uid(), patientId: p.id, ...meta, data, creado: new Date().toISOString() }); ok++; }
      catch (e) { alert('No se pudo guardar la foto: ' + e.message); }
    }
    if (ok) toast(`${ok} foto(s) guardada(s)`); route();
  };
  $('#cam').onchange = e => upload([...e.target.files]); $('#gal').onchange = e => upload([...e.target.files]);
  const draw = () => {
    const z = $('#fz').value;
    $('#gallery').innerHTML = phs.filter(f => !z || `${f.pie || ''} · ${f.zona || 'Sin zona'}` === z).map(f => `
      <div class="photo ${sel.includes(f.id) ? 'sel' : ''}" data-id="${f.id}"><img src="${f.data}" loading="lazy">
      <input type="checkbox" class="no-print" data-sel="${f.id}" ${sel.includes(f.id) ? 'checked' : ''} style="position:absolute;top:6px;left:6px;width:22px;height:22px">
      <div class="cap"><b>${fmt(f.fecha)}</b> ${esc([f.pie, f.zona].filter(Boolean).join(' · '))}<br><span class="muted">${esc(f.nota || '')}</span></div></div>`).join('');
    $$('#gallery .photo').forEach(d => d.onclick = e => { if (e.target.dataset.sel) return; photoModal(p, phs.find(f => f.id === d.dataset.id)); });
    $$('[data-sel]').forEach(c => c.onchange = () => { const id = c.dataset.sel; sel = c.checked ? [...sel.filter(x => x !== id), id].slice(-2) : sel.filter(x => x !== id); draw(); });
    $('#cmp').disabled = sel.length !== 2;
  };
  $('#fz').onchange = draw; draw();
  $('#cmp').onclick = () => {
    const [a, b] = sel.map(id => phs.find(f => f.id === id)).sort((a, b) => (a.fecha || '').localeCompare(b.fecha || ''));
    modal(`<div class="row between"><h2 style="margin:0">Comparación</h2><button data-close>Cerrar</button></div>
    <div class="compare"><div><b>Antes · ${fmt(a.fecha)}</b><img src="${a.data}"><div class="small">${esc(a.nota || '')}</div></div><div><b>Después · ${fmt(b.fecha)}</b><img src="${b.data}"><div class="small">${esc(b.nota || '')}</div></div></div>`);
  };
}
function photoModal(p, ph) {
  const m = modal(`<div class="row between"><h2 style="margin:0">${fmt(ph.fecha)} · ${esc([ph.pie, ph.zona].filter(Boolean).join(' · '))}</h2><button data-close>Cerrar</button></div>
    <img src="${ph.data}" style="width:100%;max-height:65vh;object-fit:contain;background:#111;border-radius:8px;margin:10px 0">
    <div class="row"><input id="pnota" value="${esc(ph.nota || '')}" placeholder="Nota" style="flex:1"><button id="psave">Guardar nota</button></div>
    <div class="row" style="margin-top:10px"><button id="pasis">🔎 Asistente por signos</button>
      <button class="danger" id="pdel" style="margin-left:auto">Eliminar foto</button></div>`);
  $('#psave', m).onclick = async () => { ph.nota = $('#pnota', m).value; await DB.put('photos', ph); toast('Nota guardada'); };
  $('#pdel', m).onclick = async () => { if (confirm('¿Eliminar esta foto?')) { await DB.del('photos', ph.id); m.remove(); route(); } };
  $('#pasis', m).onclick = () => { m.remove(); openAssistant(p); };
}

/* ---------------- asistente por signos (sin IA, sin internet) ---------------- */
function scoreSignos(selected, p) {
  const sc = {}, why = {};
  selected.forEach(i => { const s = KB_SIGNOS[i]; Object.entries(s.m).forEach(([id, w]) => { sc[id] = (sc[id] || 0) + w; (why[id] = why[id] || []).push(s.t); }); });
  const a = p?.ant || {};
  const ctx = { ulcera_neuropatica: a.diabetes, infeccion_pie_diabetico: a.diabetes, charcot: a.diabetes, neuropatia: a.diabetes || a.neuroOtra, eap: a.eap || a.tabaco, ulcera_isquemica: a.eap, ulcera_venosa: a.ivc, gota: a.gota, artritis_reumatoide: a.ar, psoriasis_ungueal: a.psoriasis, psoriasis_plantar: a.psoriasis };
  Object.entries(ctx).forEach(([id, b]) => { if (b && sc[id]) { sc[id] += 1; why[id].push('antecedente del paciente'); } });
  const max = Math.max(1, ...Object.values(sc));
  return Object.entries(sc).sort((x, y) => y[1] - x[1]).slice(0, 8).map(([id, s]) => ({ k: kbById(id), pct: Math.round(100 * s / max), why: why[id] })).filter(r => r.k);
}
function assistantHtml() {
  const groups = [...new Set(KB_SIGNOS.map(s => s.g))];
  return `<input id="sq" placeholder="Filtrar signos…" style="margin-bottom:8px">
    ${groups.map(g => `<details class="sg" open><summary><b>${esc(g)}</b></summary><div class="checks" style="flex-direction:column;gap:0">
      ${KB_SIGNOS.map((s, i) => s.g === g ? `<label class="check" data-st="${esc(s.t.toLowerCase())}"><input type="checkbox" data-si="${i}">${esc(s.t)}</label>` : '').join('')}</div></details>`).join('')}`;
}
function bindAssistant(root, p, onAdd) {
  const out = $('#sres', root);
  const draw = () => {
    const sel = $$('[data-si]:checked', root).map(c => +c.dataset.si);
    const res = scoreSignos(sel, p);
    out.innerHTML = !sel.length ? '<p class="muted">Marca los signos que observas para ver los diagnósticos posibles.</p>' :
      `<div class="alert info small">Orientación según la base clínica de PodoScan: ordena diagnósticos compatibles con los signos marcados. Confirmar con el examen clínico.</div>` +
      res.map(r => `<div class="card" style="margin-bottom:8px"><div class="row between"><div><b>${esc(r.k.n)}</b> <span class="badge ok">CIE-10 ${esc(r.k.cie)}</span>
        ${r.k.deriv.urg === 'urgente' ? '<span class="badge danger">derivación urgente</span>' : ''}</div>
        <div class="row">${onAdd ? `<button type="button" data-add="${r.k.id}">+ Agregar</button>` : ''}<a class="btn" href="#/conocimiento/${r.k.id}" target="_blank">Ver ficha</a></div></div>
        <div style="background:var(--accent-2);border-radius:6px;height:8px;margin:6px 0"><div style="width:${r.pct}%;background:var(--accent);height:8px;border-radius:6px"></div></div>
        <div class="small muted">Coincide: ${r.why.map(esc).join(' · ')}</div>
        ${r.k.alarma.length ? `<div class="small" style="color:var(--danger)">Alarma: ${r.k.alarma.slice(0, 3).map(esc).join(' · ')}</div>` : ''}</div>`).join('');
    $$('[data-add]', out).forEach(b => b.onclick = () => { onAdd(b.dataset.add); b.textContent = '✓ Agregado'; b.disabled = true; });
  };
  root.addEventListener('change', e => { if (e.target.dataset.si !== undefined) draw(); });
  $('#sq', root).oninput = e => { const q = e.target.value.toLowerCase(); $$('[data-st]', root).forEach(l => l.style.display = l.dataset.st.includes(q) ? '' : 'none'); };
  draw();
}
function openAssistant(p, onAdd) {
  const m = modal(`<div class="row between"><h2 style="margin:0">🔎 Asistente por signos${p ? ' · ' + esc(p.nombre) : ''}</h2><button data-close>Cerrar</button></div>
    <div class="grid g2" style="margin-top:10px"><div>${assistantHtml()}</div><div id="sres"></div></div>`);
  bindAssistant(m, p, onAdd);
}
function viewAsistente() {
  app().innerHTML = `<h1>🔎 Asistente por signos</h1><p class="muted">Marca lo que observas y la app ordena los diagnósticos posibles según la base clínica. Funciona sin internet y no envía datos a nadie.</p>
    <div class="grid g2"><div class="card">${assistantHtml()}</div><div id="sres"></div></div>`;
  bindAssistant(app(), null, null);
}

/* ---- Derivaciones ---- */
async function tabDeriv(p, el, sub) {
  const refs = (await DB.byPatient('referrals', p.id)).sort(byDateDesc);
  if (!sub) {
    el.innerHTML = `<div class="row between"><h2 style="margin:0">Derivaciones / interconsultas</h2><a class="btn primary" href="#/p/${p.id}/derivaciones/nueva">+ Nueva derivación</a></div>
      <table style="margin-top:10px"><thead><tr><th>Fecha</th><th>Especialidad</th><th>Urgencia</th><th>Motivo</th><th>Estado</th></tr></thead><tbody>
      ${refs.map(r => `<tr class="click" onclick="location.hash='#/p/${p.id}/derivaciones/${r.id}'"><td>${fmt(r.fecha)}</td><td>${esc(r.especialidad)}</td><td><span class="badge ${r.urgencia === 'Urgente' ? 'danger' : r.urgencia === 'Preferente' ? 'warn' : ''}">${esc(r.urgencia)}</span></td><td>${esc(r.motivo)}</td><td>${esc(r.estado)}</td></tr>`).join('')}</tbody></table>
      ${refs.length ? '' : '<p class="muted">Sin derivaciones.</p>'}`;
    return;
  }
  const [evs, vis, phs] = await Promise.all(['evaluations', 'visits', 'photos'].map(s => DB.byPatient(s, p.id)));
  evs.sort(byDateDesc); vis.sort(byDateDesc); phs.sort(byDateDesc);
  let r = sub.startsWith('nueva') ? null : refs.find(x => x.id === sub);
  const qv = new URLSearchParams(location.hash.split('?')[1] || '').get('v');
  const sv = vis.find(v => v.id === qv) || vis[0];
  const base = r || {
    fecha: today(), urgencia: 'Rutina', estado: 'Borrador',
    hallazgos: [sv && `Sesión ${fmt(sv.fecha)}: ${sv.hallazgos || ''}`, sv?.diags?.length && `Diagnóstico podológico: ${sv.diags.map(diagName).join(', ')}`, evs[0] && evalSummary(p, evs[0]).replace(/<\/div>/g, '\n').replace(/<[^>]+>/g, '')].filter(Boolean).join('\n'),
    tratamiento: sv?.tratamiento || '', fotos: [],
  };
  el.innerHTML = `<form id="rf"><div class="card"><div class="grid g4">${F.d('Fecha', 'fecha')}${F.s('Especialidad / profesional', 'especialidad', ['', ...KB_DERIVACION])}
      ${F.s('Urgencia', 'urgencia', ['Rutina', 'Preferente', 'Urgente'])}${F.s('Estado', 'estado', ['Borrador', 'Enviada', 'Respondida', 'Cerrada'])}</div>
      ${F.t('Dirigida a (nombre / centro, opcional)', 'destinatario')}
      ${F.ta('Motivo de derivación', 'motivo')}${F.ta('Hallazgos clínicos relevantes', 'hallazgos', 'style="min-height:120px"')}
      ${F.ta('Tratamiento podológico realizado', 'tratamiento')}${F.ta('Solicitud / pregunta al especialista', 'solicitud')}${F.ta('Respuesta / contrarreferencia recibida', 'respuesta')}</div>
    <div class="card"><h3 style="margin-top:0">Adjuntar fotos al informe</h3><div class="photos">${phs.map(ph => `<label class="photo" style="cursor:pointer"><img src="${ph.data}"><div class="cap"><input type="checkbox" name="fotos" value="${ph.id}" data-multi>${fmt(ph.fecha)} ${esc(ph.zona || '')}</div></label>`).join('') || '<span class="muted small">Sin fotos.</span>'}</div></div>
    <div class="row no-print"><button class="primary" type="submit">Guardar</button><button type="button" id="rprint">🖨️ Imprimir / PDF</button><a class="btn" href="#/p/${p.id}/derivaciones">Volver</a>
    ${r ? '<button type="button" class="danger" id="delR" style="margin-left:auto">Eliminar</button>' : ''}</div></form>`;
  const f = $('#rf'); fillForm(f, base);
  const save = async () => { const d = { ...r, ...readForm(f), id: r?.id || uid(), patientId: p.id }; await DB.put('referrals', d); r = d; return d; };
  f.onsubmit = async e => { e.preventDefault(); const d = await save(); toast('Derivación guardada'); location.hash = `#/p/${p.id}/derivaciones/${d.id}`; };
  $('#rprint').onclick = async () => { const d = await save(); printReferral(p, d, phs.filter(ph => (d.fotos || []).includes(ph.id))); };
  if (r) $('#delR').onclick = async () => { if (confirm('¿Eliminar derivación?')) { await DB.del('referrals', r.id); location.hash = `#/p/${p.id}/derivaciones`; } };
}

/* ---- impresión ---- */
const PRINT_CSS = `body{font:13px/1.5 system-ui,Segoe UI,sans-serif;color:#111;margin:28px}h1{font-size:19px;margin:0}h2{font-size:15px;border-bottom:1px solid #ccc;padding-bottom:3px;margin-top:20px}
  .hdr{display:flex;justify-content:space-between;border-bottom:2px solid #0f7c80;padding-bottom:8px;margin-bottom:12px}.muted{color:#555}.photos{display:flex;flex-wrap:wrap;gap:8px}.photos div{width:31%}.photos img{width:100%;border:1px solid #ccc}
  table{border-collapse:collapse;width:100%}td,th{border:1px solid #ccc;padding:4px 6px;text-align:left;vertical-align:top}.sign{margin-top:60px;text-align:center}.pre{white-space:pre-wrap}@media print{.np{display:none}}`;
async function printDoc(title, body) {
  const w = window.open('', '_blank'); if (!w) return alert('Permite las ventanas emergentes para imprimir.');
  w.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>${PRINT_CSS}</style></head><body><button class="np" onclick="print()">Imprimir / Guardar PDF</button>${body}</body></html>`);
  w.document.close();
}
async function profHeader(title) {
  const c = await getCfg();
  return { c, html: `<div class="hdr"><div><h1>${esc(title)}</h1><div class="muted">${esc(c.consulta || '')} ${esc(c.direccion || '')}</div></div>
    <div style="text-align:right"><b>${esc(c.nombre || 'Podóloga clínica')}</b><br>${c.rutProf ? 'RUT ' + esc(c.rutProf) + '<br>' : ''}${c.registro ? 'Reg. SIS ' + esc(c.registro) + '<br>' : ''}${esc(c.telefono || '')} ${esc(c.email || '')}</div></div>`,
    sign: `<div class="sign">______________________________<br>${esc(c.nombre || '')}<br>Podóloga clínica${c.registro ? ' · Reg. SIS ' + esc(c.registro) : ''}</div>` };
}
const patBlock = p => `<table><tr><th>Paciente</th><td>${esc(p.nombre)}</td><th>RUT</th><td>${esc(p.rut)}</td></tr><tr><th>Edad</th><td>${age(p.nacimiento)} años</td><th>Teléfono</th><td>${esc(p.telefono)}</td></tr>
  <tr><th>Antecedentes</th><td colspan="3">${patientFlags(p).map(f => esc(f[1])).join(', ') || '—'}${p.ant?.medicamentos ? '<br>Medicamentos: ' + esc(p.ant.medicamentos) : ''}</td></tr></table>`;
async function printReferral(p, r, photos) {
  const { html, sign } = await profHeader('Interconsulta / Derivación podológica');
  printDoc('Derivación ' + p.nombre, `${html}<p><b>Fecha:</b> ${fmt(r.fecha)} &nbsp; <b>A:</b> ${esc(r.especialidad)}${r.destinatario ? ' — ' + esc(r.destinatario) : ''} &nbsp; <b>Prioridad:</b> ${esc(r.urgencia)}</p>
    ${patBlock(p)}<h2>Motivo de derivación</h2><div class="pre">${esc(r.motivo)}</div><h2>Hallazgos clínicos</h2><div class="pre">${esc(r.hallazgos)}</div>
    <h2>Tratamiento podológico realizado</h2><div class="pre">${esc(r.tratamiento)}</div><h2>Solicitud</h2><div class="pre">${esc(r.solicitud)}</div>
    ${photos.length ? `<h2>Registro fotográfico</h2><div class="photos">${photos.map(ph => `<div><img src="${ph.data}"><div class="muted">${fmt(ph.fecha)} ${esc([ph.pie, ph.zona].filter(Boolean).join(' · '))}</div></div>`).join('')}</div>` : ''}
    <p class="muted">Agradezco su evaluación y contrarreferencia.</p>${sign}`);
}
async function tabInforme(p, el) {
  el.innerHTML = `<div class="card"><h2 style="margin-top:0">Informe clínico</h2><p class="muted">Genera un informe imprimible (o PDF) con la ficha, la última evaluación, las sesiones y fotos seleccionadas.</p>
    <div class="checks">${F.c('iEval', 'Incluir evaluación integral más reciente')}${F.c('iSes', 'Incluir sesiones')}${F.c('iFot', 'Incluir fotos (últimas 9)')}</div>
    <button class="primary" id="gen" style="margin-top:10px">🖨️ Generar informe</button></div>`;
  ['iEval', 'iSes', 'iFot'].forEach(n => $(`[name=${n}]`, el).checked = true);
  $('#gen').onclick = async () => {
    const o = readForm(el);
    const [evs, vis, phs] = await Promise.all(['evaluations', 'visits', 'photos'].map(s => DB.byPatient(s, p.id)));
    evs.sort(byDateDesc); vis.sort(byDateDesc); phs.sort(byDateDesc);
    const { html, sign } = await profHeader('Informe podológico');
    const ev = evs[0];
    printDoc('Informe ' + p.nombre, `${html}<p><b>Fecha de emisión:</b> ${fmt(today())}</p>${patBlock(p)}
      ${p.motivo ? `<h2>Motivo de consulta</h2><div class="pre">${esc(p.motivo)}</div>` : ''}
      ${o.iEval && ev ? `<h2>Evaluación integral (${fmt(ev.fecha)})</h2>${evalSummary(p, ev)}${ev.impresion ? `<p><b>Impresión diagnóstica:</b> ${esc(ev.impresion)}</p>` : ''}${ev.plan ? `<p><b>Plan:</b> ${esc(ev.plan)}</p>` : ''}` : ''}
      ${o.iSes && vis.length ? `<h2>Sesiones</h2><table><tr><th>Fecha</th><th>Diagnóstico</th><th>Hallazgos / tratamiento</th><th>EVA</th><th>Evol.</th></tr>${vis.map(v => `<tr><td>${fmt(v.fecha)}</td><td>${(v.diags || []).map(diagName).map(esc).join(', ')}</td><td>${esc(v.hallazgos)}${v.tratamiento ? '<br><i>' + esc(v.tratamiento) + '</i>' : ''}</td><td>${esc(v.eva)}</td><td>${esc(v.evolucion)}</td></tr>`).join('')}</table>` : ''}
      ${o.iFot && phs.length ? `<h2>Registro fotográfico</h2><div class="photos">${phs.slice(0, 9).map(ph => `<div><img src="${ph.data}"><div class="muted">${fmt(ph.fecha)} ${esc([ph.pie, ph.zona].filter(Boolean).join(' · '))}</div></div>`).join('')}</div>` : ''}
      ${sign}`);
  };
}

/* ---------------- controles / agenda ---------------- */
async function viewAgenda() {
  const [pts, vis, evs] = await Promise.all([DB.all('patients'), DB.all('visits'), DB.all('evaluations')]);
  const t = today(), pm = Object.fromEntries(pts.map(p => [p.id, p]));
  const last = {}; vis.forEach(v => { if (!last[v.patientId] || v.fecha > last[v.patientId].fecha) last[v.patientId] = v; });
  const lastE = {}; evs.forEach(e => { if (!lastE[e.patientId] || e.fecha > lastE[e.patientId].fecha) lastE[e.patientId] = e; });
  const rows = Object.values(last).filter(v => v.proximo && pm[v.patientId]).sort((a, b) => a.proximo.localeCompare(b.proximo));
  const noCtrl = pts.filter(p => !last[p.id]?.proximo);
  app().innerHTML = `<h1>Controles programados</h1>
    <div class="card"><table><thead><tr><th>Fecha control</th><th>Paciente</th><th>Último motivo</th><th>Riesgo IWGDF</th><th>Alertas</th></tr></thead><tbody>
    ${rows.map(v => { const p = pm[v.patientId], r = riskIWGDF(p, lastE[p.id]); return `<tr class="click" onclick="location.hash='#/p/${p.id}'"><td><span class="badge ${v.proximo < t ? 'danger' : v.proximo === t ? 'warn' : ''}">${fmt(v.proximo)}${v.proximo < t ? ' · vencido' : v.proximo === t ? ' · hoy' : ''}</span></td>
      <td><b>${esc(p.nombre)}</b><br><span class="small muted">${esc(p.telefono || '')}</span></td><td>${esc(v.motivo || '')}</td><td>${r ? r.label : '—'}</td><td>${flagsHtml(p)}</td></tr>`; }).join('')}</tbody></table>
    ${rows.length ? '' : '<p class="muted">No hay controles programados. Se agendan en el campo “Próximo control” de cada sesión.</p>'}</div>
    ${noCtrl.length ? `<div class="card"><h2 style="margin-top:0">Pacientes sin próximo control (${noCtrl.length})</h2>${noCtrl.map(p => `<a class="badge" href="#/p/${p.id}">${esc(p.nombre)}</a>`).join(' ')}</div>` : ''}`;
}

/* ---------------- base de conocimiento ---------------- */
function kbItemHtml(k, open) {
  const li = a => a?.length ? `<ul>${a.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : '<p class="muted small">—</p>';
  return `<details class="card kb-item" id="kb-${k.id}" ${open ? 'open' : ''}><summary>${esc(k.n)} ${k.cie ? `<span class="badge ok">CIE-10 ${esc(k.cie)}</span> ` : ''}<span class="badge">${esc(k.cat)}</span> <span class="badge ${k.deriv.urg === 'urgente' ? 'danger' : k.deriv.urg === 'preferente' ? 'warn' : ''}">derivación ${esc(k.deriv.urg)}</span></summary>
    <p>${esc(k.desc)}</p>
    <div class="grid g2"><div><b>Signos / presentación</b>${li(k.signos)}</div><div><b>Diagnóstico diferencial</b>${li(k.dif)}</div></div>
    ${k.clasif && k.clasif !== '—' ? `<p><b>Clasificación:</b> ${esc(k.clasif)}</p>` : ''}
    <b>Manejo podológico</b>${li(k.trat)}
    ${k.med.length ? `<b>Medicación</b><ul>${k.med.map(m => `<li>${m.t === 'Rx' ? '<span class="badge warn">Indicación médica</span>' : '<span class="badge ok">Tópico / OTC</span>'} <b>${esc(m.f)}</b> — ${esc(m.d)}</li>`).join('')}</ul>` : ''}
    <p><b>Derivar a:</b> ${esc(k.deriv.a)} — ${esc(k.deriv.cuando)}</p>
    ${k.alarma.length ? `<div class="alert danger small"><b>Signos de alarma:</b> ${k.alarma.map(esc).join(' · ')}</div>` : ''}
    <p class="small"><b>Seguimiento:</b> ${esc(k.seg)}</p>
    <p class="small muted">Fuentes: ${k.fuente.map(f => esc(KB_FUENTES[f] || f)).join(' · ')}</p></details>`;
}
function viewKB(focus) {
  app().innerHTML = `<div class="row between"><h1>Base clínica podológica</h1><a class="btn primary" href="#/asistente">🔎 Asistente por signos</a></div><p class="muted">${KB.length} entidades: uñas, piel, pie diabético/vascular, neurológico y biomecánica. Busca por nombre o por signo (ej.: “puntos negros”, “dolor matinal”, “Hutchinson”).</p>
    <div class="alert info small">Material de apoyo basado en guías clínicas (IWGDF 2023, NICE CKS, BAD, AAD, AAOS, JOSPT, ESVS, MINSAL). No reemplaza el juicio profesional; verificar competencias legales y protocolos locales. “Indicación médica” = fármacos que en Chile debe prescribir un médico.</div>
    <div class="row card"><input id="kq" placeholder="Buscar…" style="flex:1"><select id="kc" style="max-width:260px"><option value="">Todas las categorías</option>${opts(KB_CATEGORIAS)}</select></div>
    <div id="kbl"></div>
    <div class="card"><h2 style="margin-top:0">Escalas incluidas en la evaluación</h2><ul class="small">
      <li><b>Riesgo IWGDF 2023:</b> 0 sin LOPS ni EAP (control anual); 1 LOPS o EAP (6–12 m); 2 LOPS+EAP, LOPS+deformidad o EAP+deformidad (3–6 m); 3 LOPS o EAP + úlcera/amputación previa o ERC terminal (1–3 m).</li>
      <li><b>FPI-6:</b> 6 ítems de −2 a +2; total 0 a +5 neutro, +6 a +9 pronado, ≥+10 muy pronado, −1 a −4 supinado, ≤−5 muy supinado.</li>
      <li><b>ITB:</b> >1,3 no compresible; 0,9–1,3 normal; 0,7–0,89 EAP leve; 0,4–0,69 moderada; <0,4 severa.</li>
      <li><b>Códigos CIE-10</b> (OMS, versión usada en Chile). “E1x” = E10–E14 según el tipo de diabetes. Verificar el código final con la tabla vigente del MINSAL.</li>
      <li><b>Escala de Manchester</b> para hallux valgus (0–3). <b>EVA</b> 0–10 para dolor. <b>Wagner / Texas / IWGDF-IDSA</b> para úlceras e infección (ver entradas).</li></ul>
      <h3>Fuentes</h3><ul class="small">${Object.values(KB_FUENTES).map(f => `<li>${esc(f)}</li>`).join('')}</ul></div>`;
  const draw = () => {
    const q = $('#kq').value.toLowerCase(), c = $('#kc').value;
    const list = KB.filter(k => (!c || k.cat === c) && (!q || JSON.stringify(k).toLowerCase().includes(q)));
    $('#kbl').innerHTML = list.map(k => kbItemHtml(k, k.id === focus || (q && list.length <= 3))).join('') || '<p class="muted">Sin resultados.</p>';
  };
  $('#kq').oninput = draw; $('#kc').onchange = draw; draw();
  if (focus) setTimeout(() => $(`#kb-${focus}`)?.scrollIntoView({ behavior: 'smooth' }), 50);
}

/* ---------------- ajustes y respaldo ---------------- */
async function viewSettings() {
  const c = await getCfg(), u = Auth.user;
  const names = { patients: 'pacientes', evaluations: 'evaluaciones', visits: 'sesiones', photos: 'fotos', referrals: 'derivaciones' };
  const counts = await Promise.all(Object.keys(names).map(async s => [s, await DB.count(s)]));
  app().innerHTML = `<h1>Ajustes y respaldo</h1>
    <div class="card"><h2 style="margin-top:0">Mi cuenta</h2>
      <p>Sesión iniciada como <b>${esc(u?.name || '')}</b> ${esc(u?.email || '')}</p>
      <details><summary>Cambiar contraseña</summary><form id="pwf" class="grid g3" style="margin-top:8px">
        ${F.t('Contraseña actual', 'oldPassword', 'type="password" autocomplete="current-password" required')}
        ${F.t('Nueva contraseña (mín. 10 caracteres)', 'password', 'type="password" autocomplete="new-password" minlength="10" required')}
        ${F.t('Repetir nueva contraseña', 'passwordConfirm', 'type="password" autocomplete="new-password" minlength="10" required')}
        <div><button class="primary" type="submit">Cambiar contraseña</button></div></form></details>
      <div class="row" style="margin-top:10px"><button id="lo">Cerrar sesión</button></div></div>
    <form id="sf"><div class="card"><h2 style="margin-top:0">Datos de la profesional (aparecen en informes y derivaciones)</h2>
      <div class="grid g3">${F.t('Nombre', 'nombre')}${F.t('RUT', 'rutProf')}${F.t('N° registro Superintendencia de Salud', 'registro')}
      ${F.t('Nombre de la consulta', 'consulta')}${F.t('Dirección', 'direccion')}${F.t('Teléfono', 'telefono')}${F.t('Email', 'email')}</div>
      <div class="row" style="margin-top:10px"><button class="primary" type="submit">Guardar datos</button></div></div></form>
    <div class="card"><h2 style="margin-top:0">Instalar en el celular o tablet</h2>
      <ul class="small"><li><b>Android (Chrome):</b> menú ⋮ → «Instalar app».</li>
      <li><b>iPhone / iPad (Safari):</b> botón Compartir → «Agregar a inicio».</li>
      <li>Inicia sesión con la misma cuenta en el teléfono y en el computador: verás las mismas fichas en ambos.</li></ul></div>
    <div class="card"><h2 style="margin-top:0">Mis datos y respaldo</h2>
      <p class="small">Tus datos están guardados en el servidor de PodoScan y solo tú puedes verlos: ${counts.map(([s, n]) => `${n} ${names[s]}`).join(', ')}.
      Además, descarga un respaldo propio de vez en cuando (contiene datos sensibles de salud: guárdalo en un lugar seguro).</p>
      <p class="small muted">Último respaldo descargado: ${c.lastBackup ? new Date(c.lastBackup).toLocaleString('es-CL') : 'nunca'}</p>
      <div class="row"><button class="primary" id="exp">⬇️ Descargar respaldo (.json)</button>
      <button id="shareB" ${navigator.canShare ? '' : 'hidden'}>📤 Compartir respaldo</button>
      <label class="btn" style="margin:0;color:inherit">⬆️ Importar respaldo<input type="file" accept=".json,application/json" id="imp" hidden></label>
      <button class="danger" id="wipe" style="margin-left:auto">Borrar todos mis datos</button></div><div id="impOut" class="small"></div></div>`;
  const f = $('#sf'); fillForm(f, c);
  f.onsubmit = async e => { e.preventDefault(); await DB.put('settings', { ...c, ...readForm(f), id: cfgId() }); toast('Datos guardados'); };
  $('#lo').onclick = logout;
  $('#pwf').onsubmit = async e => {
    e.preventDefault(); const d = readForm(e.target);
    if (d.password !== d.passwordConfirm) return alert('Las contraseñas nuevas no coinciden.');
    try { await api('PATCH', `/api/collections/users/records/${u.id}`, d); Auth.clear(); alert('Contraseña cambiada. Vuelve a iniciar sesión.'); route(); }
    catch (err) { alert('No se pudo cambiar: ' + (err.data?.data?.oldPassword?.message || err.data?.data?.password?.message || err.message)); }
  };
  const buildBackup = async () => {
    const data = { app: 'PodoScan', version: 2, exportado: new Date().toISOString() };
    for (const s of STORES) data[s] = await DB.all(s);
    return new File([JSON.stringify(data)], `podoscan-respaldo-${today()}.json`, { type: 'application/json' });
  };
  const markBackup = async () => DB.put('settings', { ...(await getCfg()), lastBackup: new Date().toISOString() });
  $('#exp').onclick = async () => {
    toast('Preparando respaldo…'); const file = await buildBackup();
    const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = file.name; a.click();
    await markBackup(); toast('Respaldo descargado');
  };
  $('#shareB').onclick = async () => {
    const file = await buildBackup();
    if (!navigator.canShare?.({ files: [file] })) return alert('Este navegador no permite compartir archivos. Usa “Descargar respaldo”.');
    if (!confirm('El respaldo contiene datos de salud de tus pacientes. Compártelo solo a un lugar privado y seguro. ¿Continuar?')) return;
    try { await navigator.share({ files: [file], title: 'Respaldo PodoScan' }); await markBackup(); toast('Respaldo compartido'); }
    catch (e) { if (e.name !== 'AbortError') alert('No se pudo compartir: ' + e.message); }
  };
  $('#imp').onchange = async e => {
    const file = e.target.files[0]; if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      if (data.app !== 'PodoScan') throw new Error('El archivo no es un respaldo de PodoScan');
      if (!confirm(`¿Importar el respaldo del ${fmt(data.exportado)} a tu cuenta?\nLos registros que ya existan se actualizan.`)) return;
      const out = $('#impOut');
      const { n, err } = await importRecords(data, k => out.textContent = `Importando… ${k} registros`);
      out.textContent = `Importados ${n} registros${err ? `, ${err} con error` : ''}.`; toast('Respaldo importado');
    } catch (err) { alert('Error al importar: ' + err.message); }
  };
  $('#wipe').onclick = async () => {
    if (!await confirmDanger({ title: 'Borrar todos mis datos', word: 'BORRAR TODO', button: 'Borrar todo',
      body: 'Se borrarán del servidor <b>todos</b> tus pacientes, fotos y registros. No se puede deshacer. Descarga antes un respaldo si lo necesitas.' })) return;
    for (const s of STORES) await DB.clear(s); toast('Datos borrados'); location.hash = '#/';
  };
}

/* ---------------- inicio ---------------- */
let deferredInstall = null;
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferredInstall = e; $('#installBtn').hidden = false; });
$('#installBtn').onclick = async () => { if (!deferredInstall) return; deferredInstall.prompt(); await deferredInstall.userChoice; deferredInstall = null; $('#installBtn').hidden = true; };
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js').catch(e => console.warn('SW', e));
$('#logoutBtn').onclick = logout;
window.addEventListener('online', () => $('#offline').hidden = true);
window.addEventListener('offline', () => $('#offline').hidden = false);
$('#offline').hidden = navigator.onLine;

(async () => {
  await refreshSession();
  route();
  setInterval(refreshSession, 60 * 60 * 1000);
})();
