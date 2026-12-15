'use strict';
/* ChapeoYa · app conectada a Supabase.
   Todo lo que cambia datos pasa por funciones del servidor (rpc); aquí solo se muestra y se pide. */
(function () {
const CFG = window.CHAPEOYA || {};
const sb = window.supabase.createClient(CFG.url, CFG.key);

/* ---------- Utilidades ---------- */
const $ = id => document.getElementById(id);
const esc = s => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const col = n => '₡' + Math.round(n).toLocaleString('es-CR');
const hr = h => (h % 12 || 12) + ':00 ' + (h < 12 ? 'a. m.' : 'p. m.');
const H = [7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18];
const TZ = 'America/Costa_Rica';
function crNow() {
  const o = {};
  new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' })
    .formatToParts(new Date()).forEach(p => { o[p.type] = p.value; });
  return { date: o.year + '-' + o.month + '-' + o.day, hour: (+o.hour) % 24 };
}
const hoy = () => crNow().date;
const horaCR = () => crNow().hour;
const addDays = (iso, n) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const WD = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
function dayLabel(iso) {
  const t = hoy();
  if (iso === t) return 'Hoy';
  if (iso === addDays(t, 1)) return 'Mañana';
  const d = new Date(iso + 'T12:00:00Z');
  return WD[d.getUTCDay()] + ' ' + d.getUTCDate();
}
const phone = t => { t = String(t || '').replace(/[^0-9]/g, ''); return t.length === 8 ? '506' + t : t; };
const debounce = (fn, ms) => { let k; return (...a) => { clearTimeout(k); k = setTimeout(() => fn(...a), ms); }; };
function toast(t) { const e = $('toast'); e.textContent = t; e.classList.add('on'); clearTimeout(toast.k); toast.k = setTimeout(() => e.classList.remove('on'), 3200); }
function buzz() { try { navigator.vibrate && navigator.vibrate(200); } catch (x) { /* nada */ } }

const TIPOS = [
  { id: 'b', n: 'Césped bajo, mantenimiento normal', min: 150, max: 250 },
  { id: 'a', n: 'Césped alto, necesita más trabajo', min: 250, max: 400 },
  { id: 'm', n: 'Lote con maleza abundante', min: 350, max: 600 },
  { id: 'c', n: 'Terreno complicado o con pendiente' }
];
const tn = t => (TIPOS.find(x => x.id === t) || TIPOS[0]).n;
const frl = f => f === 'm' ? 'mañana (7 a 11)' : f === 't' ? 'tarde (1 a 6)' : 'cualquier hora';
const baseHoras = turnos => H.filter(h => ((turnos || []).includes('m') && h <= 11) || ((turnos || []).includes('t') && h >= 13));

/* ---------- Estado ---------- */
const S = {
  uid: null,
  cfg: { pct: 15, sinpe: '', nombre_sinpe: '', espera_h: 2, respuesta_min: 30, pago_min: 120, rend: { b: 250, a: 150, m: 100 }, zonas: ['Turrialba'] },
  perfil: null, socio: null, nombres: {}, ped: [], avisos: [], mis: [], abiertos: [], ov: {}, adm: [], tel: {},
  lista: [], listaSeq: 0, listaErr: '', cargandoLista: false,
  tab: 'cli', editPerfil: false, fotoPath: null, cedPath: null,
  fecha: null, franja: 'a', tipo: 'b', regZ: new Set(), regT: new Set(), dispSel: null, modoReg: false, zonaFijada: false
};
const durH = (m2, tipo) => tipo === 'c' ? 2 : Math.max(1, Math.ceil((m2 || 0) / ((S.cfg.rend && S.cfg.rend[tipo]) || 100)));
const horasDia = f => (S.ov[f] != null ? S.ov[f] : baseHoras(S.socio && S.socio.turnos));

/* ---------- Conexión con el servidor ---------- */
function friendly(e) {
  const m = String((e && e.message) || e || '');
  if (/failed to fetch|networkerror|load failed|network request/i.test(m)) return 'Sin conexión. Intente de nuevo.';
  if (/jwt|not authenticated|permission denied/i.test(m)) return 'Su sesión venció. Vuelva a entrar.';
  return m || 'No se pudo. Intente de nuevo.';
}
async function q(p) { const r = await p; if (r.error) throw r.error; return r.data; }
const rpc = (fn, args) => q(sb.rpc(fn, args || {}));
async function run(btn, fn) {          // ejecuta una acción, bloquea el botón y muestra errores
  if (btn) btn.disabled = true;
  try { return await fn(); }
  catch (e) { toast(friendly(e)); return undefined; }
  finally { if (btn) btn.disabled = false; }
}

async function refresh() {
  if (!S.uid) return;
  try {
    const [cfg, perfil, socio, socs, ped, avisos] = await Promise.all([
      q(sb.from('config').select('*').eq('id', 1).single()),
      q(sb.from('perfiles').select('*').eq('id', S.uid).maybeSingle()),
      q(sb.from('socios').select('*').eq('id', S.uid).maybeSingle()),
      q(sb.from('socios').select('id,nombre')),
      q(sb.from('pedidos').select('*').order('creado', { ascending: false })),
      q(sb.from('avisos').select('*').order('creado', { ascending: false }).limit(40))
    ]);
    S.cfg = cfg || S.cfg; S.perfil = perfil; S.socio = socio; S.ped = ped || []; S.avisos = avisos || [];
    S.nombres = {}; (socs || []).forEach(s => { S.nombres[s.id] = s.nombre; });
    const apr = socio && socio.estado === 'aprobado';
    const [ab, mis, ov, adm] = await Promise.all([
      apr ? rpc('trabajos_abiertos') : [],
      socio ? rpc('mis_trabajos') : [],
      socio ? q(sb.from('socio_horas').select('*').eq('socio_id', S.uid)) : [],
      perfil && perfil.is_admin ? rpc('admin_socios') : []
    ]);
    S.abiertos = ab || []; S.mis = mis || []; S.adm = adm || [];
    S.ov = {}; (ov || []).forEach(r => { S.ov[r.fecha] = r.horas; });
    // teléfono del chapeador, cuando el pago ya está confirmado
    const faltan = S.ped.filter(p => p.cliente_id === S.uid && p.pago_estado === 'confirmado' && p.socio_id && S.tel[p.id] == null);
    await Promise.all(faltan.map(async p => { try { S.tel[p.id] = (await rpc('contacto_socio', { p_pedido: p.id })) || ''; } catch (x) { /* nada */ } }));
  } catch (e) {
    if (/jwt|permission/i.test(String(e.message))) { toast('Su sesión venció. Vuelva a entrar.'); await sb.auth.signOut(); return; }
    $('boot').hidden = false; $('boot').textContent = friendly(e);
    return;
  }
  $('boot').hidden = true;
  render();
  loadLista();
}
const refreshSoon = debounce(refresh, 400);

/* ---------- Ingreso ---------- */
let modoNuevo = false;
function authMsg(e) {
  const m = String((e && e.message) || '').toLowerCase();
  if (m.includes('invalid login')) return 'Correo o contraseña incorrectos.';
  if (m.includes('already registered') || m.includes('already been')) return 'Ese correo ya tiene cuenta. Toque "Ya tengo cuenta".';
  if (m.includes('password')) return 'La contraseña debe tener al menos 8 caracteres.';
  if (m.includes('rate') || m.includes('seconds')) return 'Demasiados intentos. Espere un momento.';
  if (m.includes('email')) return 'Revise el correo.';
  if (/fetch|network/.test(m)) return 'Sin conexión. Intente de nuevo.';
  return 'No se pudo. Intente de nuevo.';
}
function authModo() {
  $('au-t').textContent = modoNuevo ? 'Crear mi cuenta' : 'Entrar';
  $('au-nw').hidden = !modoNuevo; $('au-h').hidden = !modoNuevo;
  $('au-go').textContent = modoNuevo ? 'Crear cuenta' : 'Entrar';
  $('au-sw').textContent = modoNuevo ? 'Ya tengo cuenta' : 'Soy nuevo: crear cuenta';
  $('au-p').autocomplete = modoNuevo ? 'new-password' : 'current-password';
  $('au-err').textContent = '';
}
async function authGo(btn) {
  const email = $('au-e').value.trim(), pass = $('au-p').value, nombre = $('au-n').value.trim();
  const er = !/^\S+@\S+\.\S+$/.test(email) ? 'Escriba un correo válido.'
    : modoNuevo && nombre.length < 2 ? 'Escriba su nombre.'
    : pass.length < 8 && modoNuevo ? 'La contraseña debe tener al menos 8 caracteres.'
    : !pass ? 'Escriba su contraseña.' : '';
  $('au-err').textContent = er; if (er) return;
  btn.disabled = true;
  try {
    const r = modoNuevo
      ? await sb.auth.signUp({ email, password: pass, options: { data: { nombre } } })
      : await sb.auth.signInWithPassword({ email, password: pass });
    if (r.error) { $('au-err').textContent = authMsg(r.error); return; }
    if (modoNuevo && !r.data.session) { $('au-err').textContent = 'Le enviamos un correo para confirmar su cuenta. Ábralo y vuelva aquí.'; return; }
    // el cambio de sesión lo atiende onAuthStateChange
  } catch (e) { $('au-err').textContent = authMsg(e); }
  finally { btn.disabled = false; }
}
async function entrar(session) {
  S.uid = session.user.id;
  S.fecha = horaCR() >= 18 ? addDays(hoy(), 1) : hoy();
  $('boot').hidden = false; $('boot').textContent = 'Cargando…';
  await refresh();
  suscribir();
}
function salir() {
  S.uid = null; S.perfil = null; S.socio = null; S.ped = []; S.mis = []; S.abiertos = []; S.avisos = []; S.adm = []; S.tel = {}; S.fotoPath = null;
  if (S.chan) { try { sb.removeChannel(S.chan); } catch (x) { /* nada */ } S.chan = null; }
  render();
}

/* ---------- Tiempo real ---------- */
function suscribir() {
  if (S.chan) { try { sb.removeChannel(S.chan); } catch (x) { /* nada */ } }
  try {
    S.chan = sb.channel('chapeoya-' + S.uid)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'avisos', filter: 'destino=eq.' + S.uid }, p => {
        const a = p.new || {}; toast((a.titulo || 'Aviso') + (a.cuerpo ? ': ' + a.cuerpo : '')); buzz(); refreshSoon();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'pedidos' }, () => refreshSoon())
      .subscribe();
  } catch (x) { /* si falla, queda el refresco automático */ }
}
setInterval(() => { if (S.uid && document.visibilityState === 'visible') refresh(); }, 30000);
document.addEventListener('visibilitychange', () => { if (S.uid && document.visibilityState === 'visible') refresh(); });

/* ---------- Dibujo general ---------- */
function render() {
  const dentro = !!S.uid;
  $('v-auth').hidden = dentro; $('tabs').hidden = !dentro; $('out').hidden = !dentro; $('bell').hidden = !dentro;
  if (!dentro) { $('boot').hidden = true; authModo(); ['cli', 'soc', 'adm', 'avi'].forEach(k => { $('v-' + k).hidden = true; }); return; }
  const admin = !!(S.perfil && S.perfil.is_admin);
  $('tadm').hidden = !admin;
  if (S.tab === 'adm' && !admin) S.tab = 'cli';
  document.querySelectorAll('.tab').forEach(b => b.setAttribute('aria-selected', b.dataset.t === S.tab));
  ['cli', 'soc', 'adm', 'avi'].forEach(k => { $('v-' + k).hidden = k !== S.tab; });
  const nuevos = S.avisos.filter(a => !a.leido).length;
  $('bn').textContent = nuevos; $('bn').hidden = !nuevos;
  rCli(); rSoc(); rAdm(); rAvi();
  hidratarFotos();
  const ios = /iphone|ipad/i.test(navigator.userAgent), standalone = window.navigator.standalone || (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches);
  let ocultar = false; try { ocultar = localStorage.getItem('cy-inst') === '1'; } catch (x) { /* nada */ }
  $('inst').hidden = standalone || ocultar || !S.uid;
  $('inst-t').textContent = ios ? 'En Safari toque el botón Compartir y luego "Añadir a pantalla de inicio".' : 'En el menú del navegador elija "Instalar app" o "Añadir a pantalla de inicio".';
}

// Las fotos son privadas: se piden con un enlace temporal.
const urls = new Map();
async function hidratarFotos() {
  const imgs = [...document.querySelectorAll('img[data-path]')];
  await Promise.all(imgs.map(async im => {
    const k = im.dataset.bucket + '/' + im.dataset.path;
    if (im.dataset.ok === k) return;
    try {
      if (!urls.has(k) || urls.get(k).exp < Date.now()) {
        const r = await sb.storage.from(im.dataset.bucket).createSignedUrl(im.dataset.path, 3600);
        if (r.error || !r.data) return;
        urls.set(k, { url: r.data.signedUrl, exp: Date.now() + 3000 * 1000 });
      }
      im.src = urls.get(k).url; im.dataset.ok = k;
    } catch (x) { /* nada */ }
  }));
}
const foto = (bucket, path, cls, alt) => path ? `<img ${cls ? 'class="' + cls + '"' : ''} data-bucket="${bucket}" data-path="${esc(path)}" alt="${esc(alt || 'Foto')}">` : '';

/* ---------- Avisos ---------- */
const hace = iso => { const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000); return m < 1 ? 'ahora' : m < 60 ? 'hace ' + m + ' min' : m < 1440 ? 'hace ' + Math.round(m / 60) + ' h' : 'hace ' + Math.round(m / 1440) + ' d'; };
function rAvi() {
  $('avi-list').innerHTML = S.avisos.length ? S.avisos.map(a => `<div class="av-item${a.leido ? '' : ' new'}"><b>${esc(a.titulo)}</b><p class="meta" style="color:var(--ink)">${esc(a.cuerpo)}</p><p class="meta">${esc(hace(a.creado))}</p></div>`).join('') : '<p class="empty">No hay avisos.</p>';
}

/* ---------- Cliente ---------- */
function llenarZonas() {
  const zs = S.cfg.zonas && S.cfg.zonas.length ? S.cfg.zonas : ['Turrialba'];
  ['o-z', 'c-z'].forEach(id => {
    const e = $(id), v = e.value;
    e.innerHTML = zs.map(z => '<option>' + esc(z) + '</option>').join('');
    if (zs.includes(v)) e.value = v;
  });
  if (!S.zonaFijada && S.perfil && zs.includes(S.perfil.zona)) { $('c-z').value = S.perfil.zona; $('o-z').value = S.perfil.zona; S.zonaFijada = true; }
}
function rCli() {
  const p = S.perfil, listo = !!(p && p.nombre && p.telefono) && !S.editPerfil;
  $('cli-onb').hidden = listo; $('cli-main').hidden = !listo;
  llenarZonas();
  if (!listo) { if (p && !S.editPerfil && !$('o-n').value) $('o-n').value = p.nombre || ''; return; }
  $('hello').innerHTML = 'Hola, <b>' + esc(p.nombre.split(' ')[0]) + '</b>. <button class="link" data-act="editperfil">Editar perfil</button>';
  const m = +$('c-m').value || 0;
  $('c-tp').innerHTML = TIPOS.map(x => `<button class="opt" data-act="tipo" data-tp="${x.id}" aria-pressed="${S.tipo === x.id}"><b>${esc(x.n)}</b><span>${x.min ? col(x.min) + ' a ' + col(x.max) + ' por m²' + (m ? ' · ' + col(m * x.min) + ' a ' + col(m * x.max) + ' en total' : '') : 'Se cotiza aparte'}</span></button>`).join('');
  const dias = [0, 1, 2, 3, 4].map(n => addDays(hoy(), n));
  $('c-dia').innerHTML = dias.map(d => `<button class="chip" data-act="dia" data-d="${d}" aria-pressed="${S.fecha === d}">${esc(dayLabel(d))}</button>`).join('');
  $('c-fr').innerHTML = [['a', 'Cualquier hora'], ['m', 'Mañana (7 a 11)'], ['t', 'Tarde (1 a 6)']].map(([k, t]) => `<button class="chip" data-act="franja" data-f="${k}" aria-pressed="${S.franja === k}">${t}</button>`).join('');
  $('esp').textContent = S.cfg.espera_h;
  rLista();
  const mis = S.ped.filter(x => x.cliente_id === S.uid);
  $('mis').innerHTML = mis.length ? mis.map(cardPedidoCli).join('') : '<p class="empty">Todavía no ha pedido nada.</p>';
}
function rLista() {
  const m = +$('c-m').value || 0, z = $('c-z').value;
  let h;
  if (S.tipo === 'c') h = '<p class="empty">Este tipo de trabajo se cotiza aparte. Deje su solicitud abajo y un chapeador le dará el precio.</p>';
  else if (m < 10) h = '<p class="empty">Escriba los m² para ver quién viene y cuánto cuesta.</p>';
  else if (S.listaErr) h = '<p class="empty">' + esc(S.listaErr) + '</p>';
  else if (!S.lista.length) h = S.cargandoLista ? '<p class="empty">Buscando…</p>' : '<div class="banner">No hay horas libres ese día en esa franja. Pruebe otro día arriba, o deje su solicitud abajo y avisamos de inmediato a los chapeadores de ' + esc(z) + '.</div>';
  else {
    const dn = durH(m, S.tipo);
    h = S.lista.map(s => {
      const ini = s.nombre.split(' ').map(w => w[0]).slice(0, 2).join('').toUpperCase();
      return `<article class="card"><div class="top"><div class="av">${esc(ini)}</div><div><p class="name">${esc(s.nombre)}</p><p class="meta">${esc(s.equipo)}</p></div><div class="price">${col(s.precio)}<small>por m²</small></div></div>
      <p>${esc(s.descripcion)}</p><p class="meta">Tiempo estimado: ${dn} hora${dn > 1 ? 's' : ''}</p>
      <p class="est">Para ${m} m²: ${col(s.total_est)} (SINPE ${col(s.comision_est)} + efectivo ${col(s.total_est - s.comision_est)})</p>
      <p class="dr">${esc(dayLabel(S.fecha))}</p><div class="chips">${(s.horas || []).map(x => `<button class="chip slot" data-act="slot" data-s="${s.id}" data-h="${x}">${hr(x)}</button>`).join('')}</div>
      <p class="meta">${s.trabajos ? s.trabajos + ' trabajo' + (s.trabajos > 1 ? 's' : '') + ' terminado' + (s.trabajos > 1 ? 's' : '') : 'Chapeador nuevo'}</p></article>`;
    }).join('');
  }
  $('lista').innerHTML = h;
}
async function loadLista() {
  const m = +$('c-m').value || 0, z = $('c-z').value;
  if (!S.uid || !S.perfil || m < 10 || S.tipo === 'c' || !z || !S.fecha) { S.lista = []; S.listaErr = ''; S.cargandoLista = false; if (S.uid) rLista(); return; }
  const mi = ++S.listaSeq; S.cargandoLista = true;
  try {
    const d = await rpc('socios_disponibles', { p_zona: z, p_fecha: S.fecha, p_franja: S.franja, p_m2: m, p_tipo: S.tipo });
    if (mi !== S.listaSeq) return;
    S.lista = d || []; S.listaErr = '';
  } catch (e) { if (mi !== S.listaSeq) return; S.lista = []; S.listaErr = friendly(e); }
  S.cargandoLista = false; rLista();
}
const loadListaSoon = debounce(loadLista, 350);

function validarPedido() {
  const m = +$('c-m').value, b = $('c-b').value.trim();
  const er = !(m >= 10) ? 'Escriba cuántos m² tiene (mínimo 10).' : b.length < 2 ? 'Escriba su barrio.' : !S.fotoPath ? 'Adjunte una foto del césped.' : '';
  $('c-e').textContent = er;
  if (er) { toast(er); $('c-m').scrollIntoView({ block: 'center' }); return null; }
  return { p_zona: $('c-z').value, p_barrio: b, p_m2: m, p_tipo: S.tipo, p_foto_path: S.fotoPath, p_fecha: S.fecha, p_franja: S.franja };
}
async function crearPedido(extra, okMsg) {
  const v = validarPedido(); if (!v) return;
  await rpc('crear_pedido', { ...v, ...extra });
  toast(okMsg);
  S.fotoPath = null; $('c-fl').textContent = 'Adjuntar foto del césped'; $('c-fl').classList.remove('ok'); $('c-f').value = '';
  await refresh();
  $('mis').scrollIntoView({ behavior: 'smooth' });
}

function cardPedidoCli(p) {
  const nom = p.socio_nombre || S.nombres[p.socio_id] || '';
  const titulo = p.estado === 'pendiente' && p.abierto ? 'Solicitud abierta · ' + p.zona : (nom || 'Chapeador');
  const cuando = dayLabel(p.fecha) + ', ' + (p.hora != null ? hr(p.hora) : frl(p.franja));
  return `<div class="card"><b>${esc(titulo)}</b><p class="meta">${esc(cuando)} · ${p.m2} m²${p.total != null ? ' · ' + col(p.total) : ''}</p>${estCli(p, nom)}</div>`;
}
function estCli(p, nom) {
  const cancelar = `<div class="acts"><button class="btn ghost" data-act="cancelar" data-id="${p.id}">Cancelar pedido</button></div>`;
  if (p.estado === 'cancelado') return p.pago_estado === 'no_llego' ? '<p class="no">No pudimos confirmar su pago. Si ya pagó, escríbanos.</p>' : '<p class="no">Pedido cancelado.</p>';
  if (p.estado === 'terminado') return `<p class="done">Trabajo terminado.${p.efectivo ? ' Si aún no lo hizo, pague ' + col(p.efectivo) + ' en efectivo a ' + esc(nom || 'el chapeador') + '.' : ''}</p>`;
  if (p.estado === 'aceptado') {
    if (p.pago_estado == null) return `<p class="done">Aceptado por ${esc(nom)}. Le dirá el precio del trabajo y luego le indicamos cómo pagar la comisión.</p>` + cancelar;
    if (p.pago_estado === 'por_pagar') {
      const c = S.cfg;
      return `<div class="banner" style="margin-top:10px">${c.sinpe ? `${esc(nom)} aceptó su solicitud. Para confirmarla, envíe <b>${col(p.comision)}</b> por SINPE Móvil al <b>${esc(c.sinpe)}</b>${c.nombre_sinpe ? ' a nombre de ' + esc(c.nombre_sinpe) : ''}. En el detalle escriba <b>${esc(p.codigo)}</b>.${c.pago_min ? ' Tiene ' + c.pago_min + ' minutos.' : ''}` : 'Falta que el administrador configure el número SINPE.'}</div>
      <div class="acts"><button class="btn ghost" data-act="copiar" data-v="${esc(c.sinpe)}">Copiar número</button><button class="btn" data-act="reportar" data-id="${p.id}">Ya envié el SINPE</button></div>` + cancelar;
    }
    if (p.pago_estado === 'reportado') return '<p class="meta" style="margin-top:8px">Estamos verificando su pago. Cuando lo confirmemos, el trabajo queda confirmado con el chapeador.</p>';
    if (p.pago_estado === 'confirmado') {
      const t = S.tel[p.id];
      return `<p class="done">Confirmado. ${esc(nom)} llega ${esc(dayLabel(p.fecha).toLowerCase())} a las ${hr(p.hora)}. Al terminar pague ${col(p.efectivo)} en efectivo.</p>${t ? `<a class="btn ghost" style="margin-top:10px" target="_blank" rel="noopener" href="https://wa.me/${phone(t)}">Escribirle por WhatsApp</a>` : ''}`;
    }
  }
  if (p.estado === 'pendiente') {
    if (p.abierto) return p.sin_exito_en
      ? '<p class="no">No encontramos un chapeador para ese horario. Disculpe el inconveniente. Pruebe en otro momento o en otro día; su solicitud sigue abierta y, si alguien la toma más tarde, le avisamos aquí.</p>' + cancelar
      : `<p class="meta" style="margin-top:8px">Avisamos a los chapeadores de su zona. Le respondemos en unas ${S.cfg.espera_h} horas.</p>` + cancelar;
    return `<p class="meta" style="margin-top:8px">Esperando que ${esc(nom || 'el chapeador')} acepte. Si no responde en ${S.cfg.respuesta_min} minutos, avisamos a otros chapeadores de su zona.</p>` + cancelar;
  }
  return '';
}

/* ---------- Socio ---------- */
function rSoc() {
  const me = S.socio;
  $('soc-reg').hidden = !!me; $('soc-body').hidden = !me;
  const pend = S.mis.filter(p => p.estado === 'pendiente').length;
  const nAv = me && me.estado === 'aprobado' ? S.abiertos.length : 0;
  $('bsoc').textContent = pend + nAv; $('bsoc').hidden = !(pend + nAv);
  if (!me) {
    const zs = S.cfg.zonas || [];
    $('s-z').innerHTML = zs.map(z => `<button class="chip" data-act="regz" data-z="${esc(z)}" aria-pressed="${S.regZ.has(z)}">${esc(z)}</button>`).join('');
    $('s-tu').innerHTML = [['m', 'Mañanas'], ['t', 'Tardes']].map(([k, t]) => `<button class="chip" data-act="regt" data-k="${k}" aria-pressed="${S.regT.has(k)}">${t}</button>`).join('');
    if (S.perfil && !$('s-n').value) $('s-n').value = S.perfil.nombre || '';
    if (S.perfil && !$('s-t').value) $('s-t').value = S.perfil.telefono || '';
    return;
  }
  if (me.estado !== 'aprobado') {
    $('soc-body').innerHTML = me.estado === 'rechazado'
      ? '<div class="card"><b>Su solicitud no fue aprobada.</b><p class="meta">Escríbale al administrador si cree que es un error.</p></div>'
      : '<div class="card"><b>Su solicitud está en revisión.</b><p class="meta">Cuando el administrador la apruebe, le avisamos y aquí le aparecen sus solicitudes.</p></div>';
    return;
  }
  const t0 = hoy(), now = horaCR();
  // ¿Sigue disponible hoy?
  const fin = S.mis.find(p => p.estado === 'terminado' && p.fecha === t0 && p.disp_resp == null);
  let finHtml = '';
  if (fin) {
    if (!S.dispSel) S.dispSel = new Set(horasDia(t0).filter(h => h > now));
    const hs = H.filter(h => h > now);
    finHtml = `<div class="card"><b>Trabajo terminado. ¿Sigue disponible hoy?</b><p class="meta" style="margin:4px 0 10px">Marque las horas en que puede trabajar. Los clientes verán solo esas.</p><div class="chips">${hs.map(h => `<button class="chip" data-act="dispchip" data-h="${h}" aria-pressed="${S.dispSel.has(h)}">${hr(h)}</button>`).join('') || '<span class="hint">Ya no quedan horas hoy.</span>'}</div><div class="acts"><button class="btn ghost" data-act="disp" data-v="no" data-id="${fin.id}">Terminé por hoy</button><button class="btn" data-act="disp" data-v="si" data-id="${fin.id}">Sigo disponible</button></div></div>`;
  } else S.dispSel = null;
  const pend0 = S.mis.filter(p => p.estado === 'pendiente').length;
  const abHtml = S.abiertos.length ? '<h2>Trabajos disponibles</h2>' + S.abiertos.map(p => `<article class="card"><div class="req">${foto('fotos', p.foto_path, '', 'Foto del césped')}<div><b>${esc(p.zona)} · ${esc(p.barrio)}</b><p class="meta">${p.m2} m² · ${esc(tn(p.tipo))} · ${esc(dayLabel(p.fecha))}, ${frl(p.franja)}</p></div></div>
    <p class="tot">${p.total_est == null ? 'A cotizar con el cliente' : 'Cobraría en efectivo: ' + col(p.efectivo_est)}</p><p class="meta">Elija la hora para aceptar:</p>
    <div class="chips" style="margin-top:6px">${(p.horas || []).map(h => `<button class="chip" data-act="tk" data-id="${p.id}" data-h="${h}">${hr(h)}</button>`).join('')}</div>
    <button class="link" data-act="skip" data-id="${p.id}">No me interesa</button></article>`).join('') : '';
  const lista = [...S.mis].sort((a, b) => (a.estado === 'pendiente' ? 0 : 1) - (b.estado === 'pendiente' ? 0 : 1));
  const misHtml = lista.length ? lista.map(cardTrabajo).join('') : '<p class="empty">No hay solicitudes por ahora.</p>';
  // Horario de hoy y mañana
  const ocupadas = f => { const s = new Set(); S.mis.filter(p => p.fecha === f && p.hora != null && (p.estado === 'aceptado' || p.estado === 'terminado')).forEach(p => { const fn = p.estado === 'terminado' && p.fin_h != null ? p.fin_h : p.hora + p.dur; for (let h = p.hora; h < fn; h++) s.add(h); }); return s; };
  const horario = [t0, addDays(t0, 1)].map((f, i) => { const oc = ocupadas(f), sel = horasDia(f); return `<p class="dr" style="margin-top:${i ? 14 : 0}px">${i ? 'Mañana' : 'Hoy'}</p><div class="chips">${H.filter(h => i || h > now).map(h => oc.has(h) ? `<button class="chip" disabled>${hr(h)} · ocupada</button>` : `<button class="chip" data-act="hh" data-d="${f}" data-h="${h}" aria-pressed="${sel.includes(h)}">${hr(h)}</button>`).join('') || '<span class="hint">Ya no quedan horas hoy.</span>'}</div>`; }).join('');
  const zonas = (S.cfg.zonas || []).map(z => `<button class="chip" data-act="zs" data-z="${esc(z)}" aria-pressed="${(me.zonas || []).includes(z)}">${esc(z)}</button>`).join('');
  const precios = TIPOS.filter(x => x.min).map(x => `<label class="sub" for="m-p${x.id}">${esc(x.n)} (sugerido ${col(x.min)} a ${col(x.max)})</label><input id="m-p${x.id}" data-act="precio" type="number" min="50" max="1500" value="${(me.precios || {})[x.id] || ''}">`).join('');
  const enfoque = document.activeElement && document.activeElement.id && /^m-p/.test(document.activeElement.id) ? document.activeElement.id : null;
  if (enfoque) return;                       // no pisar lo que está escribiendo
  $('soc-body').innerHTML = '<div class="cols soc"><div class="main">' + finHtml + (pend0 ? `<div class="banner">Tiene ${pend0} solicitud${pend0 > 1 ? 'es' : ''} por responder.</div>` : '') + abHtml + '<h2>Solicitudes y trabajos</h2>' + misHtml + '</div>' +
    `<div class="side"><h2>Mi horario</h2><div class="card">${horario}<hr class="sep"><div class="f"><label>Mis zonas</label><div class="chips">${zonas}</div></div><div class="f"><label>Mis precios por m² (₡)</label>${precios}</div></div></div></div>`;
}
function cardTrabajo(p) {
  const cli = p.cliente_nombre || 'Cliente';
  const cuando = dayLabel(p.fecha) + ', ' + (p.hora != null ? hr(p.hora) : frl(p.franja));
  let cuerpo = '';
  const tot = p.tipo === 'c' && p.total == null ? 'Precio a cotizar con el cliente' : 'Cobra en efectivo: ' + col(p.efectivo != null ? p.efectivo : p.total) + ' de ' + col(p.total);
  if (p.estado === 'pendiente') {
    const left = Math.max(0, Math.ceil((S.cfg.respuesta_min * 60000 - (Date.now() - new Date(p.creado).getTime())) / 60000));
    cuerpo = `<p class="meta" style="margin-top:6px">Responda en ${left} min o se abre a otros chapeadores.</p><div class="acts"><button class="btn ghost" data-act="rechazar" data-id="${p.id}">Rechazar</button><button class="btn" data-act="aceptar" data-id="${p.id}">Aceptar</button></div>`;
  } else if (p.estado === 'aceptado' && p.tipo === 'c' && p.total == null) {
    cuerpo = `<p class="meta" style="margin-top:8px">Hable con el cliente, acuerden el precio y anótelo aquí. Después el cliente paga la comisión.</p><div class="f" style="margin-top:8px"><label for="q-${p.id}">Precio acordado (₡)</label><input id="q-${p.id}" type="number" inputmode="numeric" min="5000" placeholder="Ej: 40000"></div><button class="btn" data-act="cotiz" data-id="${p.id}">Fijar precio</button>`;
  } else if (p.estado === 'aceptado' && p.pago_estado !== 'confirmado') {
    cuerpo = '<p class="meta" style="margin-top:8px">Aceptada. Esperando el pago de la comisión del cliente para confirmarla.</p>';
  } else if (p.estado === 'aceptado') {
    cuerpo = '<p class="done">Confirmada. El pago del cliente está verificado.</p><div class="acts"><button class="btn" data-act="terminar" data-id="' + p.id + '">Marcar terminado</button></div>';
  } else if (p.estado === 'terminado') cuerpo = '<p class="done">Terminada.</p>';
  const wa = p.cliente_tel ? `<a class="btn ghost" style="margin-top:10px" target="_blank" rel="noopener" href="https://wa.me/${phone(p.cliente_tel)}">WhatsApp al cliente</a>` : '';
  return `<article class="card"><div class="req">${foto('fotos', p.foto_path, '', 'Foto del césped')}<div><b>${esc(cli)} · ${esc(p.zona)}</b><p class="meta">${esc(cuando)} · ${p.m2} m² · ${esc(p.barrio)}</p>${p.senas ? '<p class="meta">' + esc(p.senas) + '</p>' : ''}</div></div><p class="tot">${tot}</p>${cuerpo}${wa}</article>`;
}

/* ---------- Admin ---------- */
function rAdm() {
  if (!(S.perfil && S.perfil.is_admin)) return;
  const pend = S.adm.filter(s => s.estado === 'pendiente'), ok = S.adm.filter(s => s.estado === 'aprobado');
  const pay = S.ped.filter(p => p.estado === 'aceptado' && ['por_pagar', 'reportado'].includes(p.pago_estado));
  $('badm').textContent = pend.length + pay.filter(p => p.pago_estado === 'reportado').length;
  $('badm').hidden = !+$('badm').textContent;
  $('a-pay').innerHTML = pay.length ? pay.map(p => `<article class="card"><b>${esc(p.cliente_nombre)} · ${col(p.comision)}</b><p class="meta">Código ${esc(p.codigo)} · ${p.m2} m² · ${esc(dayLabel(p.fecha))}, ${hr(p.hora)}${p.pago_estado === 'reportado' ? ' · dice que ya envió' : ''}</p><div class="acts"><button class="btn ghost" data-act="pc" data-v="no_llego" data-id="${p.id}">No llegó</button><button class="btn" data-act="pc" data-v="confirmado" data-id="${p.id}">Pago recibido</button></div></article>`).join('') : '<p class="empty">No hay pagos por verificar.</p>';
  const op = S.ped.filter(p => p.estado === 'pendiente' && p.abierto).sort((a, b) => new Date(a.creado) - new Date(b.creado));
  $('a-open').innerHTML = op.length ? op.map(p => {
    const zs = ok.filter(s => (s.zonas || []).includes(p.zona) && !(p.rechazos || []).includes(s.id));
    return `<article class="card"><div class="req">${foto('fotos', p.foto_path, '', 'Foto del césped')}<div><b>${esc(p.cliente_nombre)} · ${esc(p.zona)}</b><p class="meta">Barrio ${esc(p.barrio)} · ${p.m2} m² · ${esc(tn(p.tipo))} · ${esc(dayLabel(p.fecha))}, ${frl(p.franja)}</p><p class="${p.sin_exito_en ? 'no' : 'meta'}">${p.sin_exito_en ? 'Pasó la espera de ' + S.cfg.espera_h + ' h sin chapeador. Sigue abierta.' : 'Avisada automáticamente a ' + zs.length + ' socio' + (zs.length === 1 ? '' : 's') + ' de la zona.'}</p></div></div></article>`;
  }).join('') : '<p class="empty">No hay solicitudes esperando chapeador.</p>';
  const c = S.cfg, conf = S.ped.filter(p => ['confirmado'].includes(p.pago_estado));
  $('g-sum').textContent = 'Ejemplo: en un trabajo de ' + col(10000) + ', usted recibe ' + col(10000 * c.pct / 100) + ' por SINPE y el chapeador cobra ' + col(10000 - 10000 * c.pct / 100) + ' en efectivo. Comisiones confirmadas: ' + col(conf.reduce((a, p) => a + (p.comision || 0), 0)) + ' en ' + conf.length + ' pedidos.';
  cfgFill();
  const wa = s => s.telefono ? `<a class="btn ghost" style="margin-top:8px" target="_blank" rel="noopener" href="https://wa.me/${phone(s.telefono)}?text=${encodeURIComponent('Hola ' + s.nombre.split(' ')[0] + ', su perfil de ChapeoYa fue aprobado. Ya puede entrar a la app y recibir solicitudes.')}">Avisar por WhatsApp</a>` : '';
  const precios = s => ['b', 'a', 'm'].map(k => ({ b: 'bajo', a: 'alto', m: 'maleza' }[k]) + ' ' + col((s.precios || {})[k] || 0)).join(' · ');
  $('a-pend').innerHTML = pend.length ? pend.map(s => `<article class="card"><b>${esc(s.nombre)}</b><p class="meta">Celular: ${esc(s.telefono || '—')} · ${precios(s)} por m²<br>Zonas: ${esc((s.zonas || []).join(', '))}<br>Equipo: ${esc(s.equipo)}</p><p>${esc(s.descripcion)}</p>${s.cedula_path ? foto('cedulas', s.cedula_path, 'ced', 'Cédula de ' + s.nombre) : '<p class="meta">Sin foto de cédula.</p>'}<div class="acts"><button class="btn ghost" data-act="ap" data-v="rechazado" data-id="${s.id}">Rechazar</button><button class="btn" data-act="ap" data-v="aprobado" data-id="${s.id}">Aprobar</button></div></article>`).join('') : '<p class="empty">No hay solicitudes pendientes.</p>';
  const zmap = {}; ok.forEach(s => (s.zonas || []).forEach(z => { (zmap[z] = zmap[z] || []).push(s); }));
  const zl = [...new Set([...(c.zonas || []), ...Object.keys(zmap)])];
  $('a-zon').innerHTML = `<p class="meta" style="margin-bottom:10px">${ok.length} socio${ok.length === 1 ? '' : 's'} aprobado${ok.length === 1 ? '' : 's'} en total.</p>` + zl.map(z => { const l = zmap[z] || []; return `<div class="card"><b>${esc(z)} · ${l.length}</b>${l.length ? l.map(s => `<p class="meta" style="margin-top:8px"><b style="color:var(--ink)">${esc(s.nombre)}</b> · ${esc(s.telefono || 'sin celular')} · ${s.trabajos} trabajo${s.trabajos === 1 ? '' : 's'} terminado${s.trabajos === 1 ? '' : 's'}</p>`).join('') : '<p class="meta" style="margin-top:6px">Sin socios en esta zona.</p>'}</div>`; }).join('');
  $('a-ok').innerHTML = ok.length ? ok.map(s => `<article class="card"><b>${esc(s.nombre)}</b><p class="meta">${esc((s.zonas || []).join(', '))} · ${precios(s)} por m²</p>${wa(s)}<div class="acts"><button class="btn ghost" data-act="ap" data-v="rechazado" data-id="${s.id}">Quitar acceso</button></div></article>`).join('') : '<p class="empty">Aún no hay socios aprobados.</p>';
}
function cfgFill() {
  const a = document.activeElement;
  if ($('v-adm').contains(a) && a.tagName === 'INPUT') return;
  const c = S.cfg;
  $('g-pct').value = c.pct; $('g-sin').value = c.sinpe || ''; $('g-nom').value = c.nombre_sinpe || '';
  $('g-zon').value = (c.zonas || []).join(', '); $('g-resp').value = c.respuesta_min; $('g-esp').value = c.espera_h; $('g-pag').value = c.pago_min;
  $('g-rb').value = c.rend.b; $('g-ra').value = c.rend.a; $('g-rm').value = c.rend.m;
}

/* ---------- Fotos ---------- */
function comprimir(file, maxW, calidad) {
  return new Promise(res => {
    try {
      const im = new Image(), u = URL.createObjectURL(file);
      im.onload = () => {
        const k = Math.min(1, maxW / im.width), c = document.createElement('canvas');
        c.width = Math.round(im.width * k); c.height = Math.round(im.height * k);
        c.getContext('2d').drawImage(im, 0, 0, c.width, c.height); URL.revokeObjectURL(u);
        c.toBlob(b => res(b || file), 'image/jpeg', calidad);
      };
      im.onerror = () => res(file);
      im.src = u;
    } catch (x) { res(file); }
  });
}
async function subirFoto(bucket, file, maxW, calidad) {
  const blob = await comprimir(file, maxW, calidad);
  const path = S.uid + '/' + Date.now() + '.jpg';
  const r = await sb.storage.from(bucket).upload(path, blob, { contentType: 'image/jpeg', upsert: false });
  if (r.error) throw r.error;
  return path;
}

/* ---------- Eventos ---------- */
document.addEventListener('click', e => {
  const el = e.target.closest('[data-act]'); if (!el) return;
  const d = el.dataset;
  run(el, async () => {
    switch (d.act) {
      case 'tab': S.tab = d.t; render(); window.scrollTo({ top: 0 }); if (d.t === 'adm') cfgFill(); break;
      case 'avisos': S.tab = 'avi'; render(); window.scrollTo({ top: 0 }); break;
      case 'leidos': await rpc('marcar_avisos_leidos', {}); await refresh(); break;
      case 'salir': await sb.auth.signOut(); modoNuevo = false; authModo(); $('au-p').value = ''; break;
      case 'inst-x': try { localStorage.setItem('cy-inst', '1'); } catch (x) { /* nada */ } $('inst').hidden = true; break;
      case 'auth-go': await authGo(el); break;
      case 'auth-sw': modoNuevo = !modoNuevo; authModo(); break;
      case 'editperfil': S.editPerfil = true; $('o-n').value = S.perfil.nombre; $('o-t').value = S.perfil.telefono; $('o-s').value = S.perfil.senas; $('o-z').value = S.perfil.zona || $('o-z').value; rCli(); break;
      case 'perfil-go': {
        const n = $('o-n').value.trim(), t = $('o-t').value.trim();
        $('o-e').textContent = n.length < 2 ? 'Escriba su nombre.' : t.replace(/\D/g, '').length < 8 ? 'Escriba un celular de 8 dígitos.' : '';
        if ($('o-e').textContent) return;
        await rpc('guardar_perfil', { p_nombre: n, p_telefono: t, p_zona: $('o-z').value, p_senas: $('o-s').value.trim() });
        S.editPerfil = false; S.zonaFijada = false; await refresh(); break;
      }
      case 'tipo': S.tipo = d.tp; rCli(); loadLista(); break;
      case 'dia': S.fecha = d.d; rCli(); loadLista(); break;
      case 'franja': S.franja = d.f; rCli(); loadLista(); break;
      case 'slot': await crearPedido({ p_socio: d.s, p_hora: +d.h }, 'Solicitud enviada. Cuando el chapeador acepte, le pediremos el SINPE.'); break;
      case 'abierta': await crearPedido({}, 'Solicitud enviada. Avisamos a los chapeadores de su zona.'); break;
      case 'cancelar': if (!el.dataset.sure) { el.dataset.sure = 1; el.textContent = 'Toque otra vez para cancelar'; el.disabled = false; return; } await rpc('cancelar_pedido', { p_id: d.id }); toast('Pedido cancelado.'); await refresh(); break;
      case 'reportar': await rpc('reportar_pago', { p_id: d.id }); toast('Gracias. Verificamos su pago.'); await refresh(); break;
      case 'copiar': try { await navigator.clipboard.writeText(d.v); toast('Número copiado'); } catch (x) { toast('Cópielo desde la pantalla.'); } break;
      case 'regz': S.regZ.has(d.z) ? S.regZ.delete(d.z) : S.regZ.add(d.z); el.setAttribute('aria-pressed', S.regZ.has(d.z)); break;
      case 'regt': S.regT.has(d.k) ? S.regT.delete(d.k) : S.regT.add(d.k); el.setAttribute('aria-pressed', S.regT.has(d.k)); break;
      case 'socio-go': await registrarSocio(); break;
      case 'tk': await rpc('aceptar_pedido', { p_id: d.id, p_hora: +d.h }); toast('Trabajo aceptado. El cliente va a pagar la comisión.'); await refresh(); break;
      case 'skip': await rpc('rechazar_pedido', { p_id: d.id }); toast('Listo, ya no le aparece.'); await refresh(); break;
      case 'aceptar': await rpc('aceptar_pedido', { p_id: d.id }); toast('Solicitud aceptada.'); await refresh(); break;
      case 'rechazar': await rpc('rechazar_pedido', { p_id: d.id }); toast('Rechazada. La solicitud queda abierta para otros chapeadores de la zona.'); await refresh(); break;
      case 'cotiz': { const v = +$('q-' + d.id).value; if (!(v >= 5000)) { toast('Escriba el precio acordado en colones.'); return; } await rpc('fijar_cotizacion', { p_id: d.id, p_total: Math.round(v) }); toast('Precio guardado. Avisamos al cliente.'); await refresh(); break; }
      case 'terminar': await rpc('terminar_pedido', { p_id: d.id }); toast('Trabajo marcado como terminado.'); await refresh(); break;
      case 'dispchip': { const h = +d.h; S.dispSel.has(h) ? S.dispSel.delete(h) : S.dispSel.add(h); el.setAttribute('aria-pressed', S.dispSel.has(h)); break; }
      case 'disp': await rpc('responder_disp', { p_id: d.id, p_si: d.v === 'si', p_horas: d.v === 'si' ? [...S.dispSel] : [] }); S.dispSel = null; toast(d.v === 'no' ? 'Listo, descanse. Ya no aparece hoy.' : 'Seguirá apareciendo en las horas que marcó.'); await refresh(); break;
      case 'hh': {
        const set = new Set(horasDia(d.d)); const h = +d.h; set.has(h) ? set.delete(h) : set.add(h);
        const arr = [...set].sort((a, b) => a - b); S.ov[d.d] = arr; rSoc();
        try { await rpc('guardar_horas', { p_fecha: d.d, p_horas: arr }); } catch (x) { await refresh(); throw x; }
        break;
      }
      case 'zs': {
        const set = new Set(S.socio.zonas || []); set.has(d.z) ? set.delete(d.z) : set.add(d.z);
        if (!set.size) { toast('Deje al menos una zona.'); return; }
        await rpc('actualizar_socio', { p_zonas: [...set] }); await refresh(); break;
      }
      case 'ap': await rpc('aprobar_socio', { p_id: d.id, p_estado: d.v }); toast(d.v === 'aprobado' ? 'Socio aprobado' : 'Listo'); await refresh(); break;
      case 'pc': await rpc('confirmar_pago', { p_id: d.id, p_resultado: d.v }); toast(d.v === 'confirmado' ? 'Pago confirmado. El socio ya lo ve.' : 'Pedido cancelado.'); await refresh(); break;
      case 'cfg-go': await guardarConfig(); break;
      default: break;
    }
  });
});

$('c-z').onchange = () => { loadLista(); };
$('c-m').oninput = () => { rCliTipos(); loadListaSoon(); };
function rCliTipos() { if (!S.perfil) return; rCli(); }
$('c-f').onchange = async e => {
  const f = e.target.files[0]; if (!f) return;
  $('c-fl').textContent = 'Subiendo foto…';
  try { S.fotoPath = await subirFoto('fotos', f, 1000, 0.7); $('c-fl').textContent = 'Foto lista ✓'; $('c-fl').classList.add('ok'); }
  catch (x) { S.fotoPath = null; $('c-fl').textContent = 'Adjuntar foto del césped'; toast('No se pudo subir la foto. Intente de nuevo.'); }
};
$('s-c').onchange = async e => {
  const f = e.target.files[0]; if (!f) return;
  $('s-cl').textContent = 'Subiendo…';
  try { S.cedPath = await subirFoto('cedulas', f, 1200, 0.75); $('s-cl').textContent = 'Cédula lista ✓'; $('s-cl').classList.add('ok'); }
  catch (x) { S.cedPath = null; $('s-cl').textContent = 'Foto de la cédula'; toast('No se pudo subir la foto. Intente de nuevo.'); }
};
document.addEventListener('change', e => {
  const t = e.target;
  if (t.dataset && t.dataset.act === 'precio') {
    const P = {}; ['b', 'a', 'm'].forEach(k => { P[k] = +$('m-p' + k).value; });
    if (!(P.b >= 50 && P.a >= 50 && P.m >= 50)) { toast('Escriba precios válidos.'); return; }
    run(null, async () => { await rpc('actualizar_socio', { p_precios: P }); toast('Precio guardado'); await refresh(); });
  }
});

async function registrarSocio() {
  const n = $('s-n').value.trim(), t = $('s-t').value.trim(), P = { b: +$('s-pb').value, a: +$('s-pa').value, m: +$('s-pm').value };
  const er = n.length < 2 ? 'Escriba su nombre.' : t.replace(/\D/g, '').length < 8 ? 'Escriba un celular de 8 dígitos.' : !S.regZ.size ? 'Elija al menos una zona.' : !S.regT.size ? 'Elija cuándo suele estar libre.' : !(P.b >= 50 && P.a >= 50 && P.m >= 50) ? 'Escriba sus tres precios por m².' : !S.cedPath ? 'Suba la foto de la cédula.' : '';
  $('s-e').textContent = er; if (er) return;
  await rpc('registrar_socio', { p_nombre: n, p_telefono: t, p_zonas: [...S.regZ], p_precios: P, p_equipo: $('s-q').value.trim() || 'Chapeador', p_descripcion: $('s-a').value.trim() || 'Socio nuevo en ChapeoYa.', p_turnos: [...S.regT], p_cedula_path: S.cedPath });
  toast('Solicitud enviada. El administrador la revisa.'); await refresh();
}
async function guardarConfig() {
  const sin = $('g-sin').value.replace(/\D/g, '');
  if (sin.length !== 8) { toast('El SINPE Móvil tiene 8 dígitos.'); return; }
  await rpc('guardar_config', {
    p_pct: +$('g-pct').value, p_sinpe: sin, p_nombre_sinpe: $('g-nom').value.trim(),
    p_espera_h: +$('g-esp').value || 2, p_respuesta_min: +$('g-resp').value || 30, p_pago_min: +$('g-pag').value || 0,
    p_rend: { b: +$('g-rb').value || 250, a: +$('g-ra').value || 150, m: +$('g-rm').value || 100 },
    p_zonas: $('g-zon').value.split(',').map(z => z.trim()).filter(Boolean)
  });
  toast('Cobro guardado'); await refresh();
}

/* ---------- Arranque ---------- */
sb.auth.onAuthStateChange((evt, session) => {
  if (session && session.user) { setTimeout(() => { if (S.uid !== session.user.id) entrar(session); }, 0); }
  else if (S.uid) salir();
});
(async () => {
  try {
    const r = await sb.auth.getSession();
    if (r.data && r.data.session) { if (!S.uid) await entrar(r.data.session); }
    else { $('boot').hidden = true; render(); }
  } catch (e) { $('boot').textContent = friendly(e); }
})();
if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) navigator.serviceWorker.register('sw.js').catch(() => {});
window.ChapeoYa = { refresh, S };
})();
