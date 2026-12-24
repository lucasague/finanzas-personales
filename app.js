import * as C from './calc.js';
import * as S from './sincro.js';

const BUILD = '9fb47d7bc3';
const CLAVE_DATOS = 'finanzas.datos.v1';
const $ = (sel) => document.querySelector(sel);

let datos = cargar();
C.ponerCambiosFijos(datos.cambiosFijos);
// Pide al navegador que no borre los datos de la app si falta espacio o hace limpieza.
try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (e) { /* sin soporte */ }
let mes = C.claveMes(C.hoyISO());
let año = añoDeHoy(); // primer mes del año que se ve en el Historial
let rango = null; // en el Historial, { desde, hasta } si se mira un rango de meses en vez del año
let vista = 'resumen';
let editandoMov = null; // id del movimiento en edición, o null si es nuevo
let editandoTrans = null; // id de la transferencia en edición, o null si es nueva
let llegaTocado = false; // si la persona ha escrito a mano cuánto llega en una transferencia
let editandoCat = null; // id de la categoría en edición, o null si es nueva
let editandoCuenta = null; // id de la cuenta en edición, o null si es nueva
let editandoDeuda = null; // id de la deuda abierta, o null si es nueva
let volverADeuda = false; // al cerrar la hoja de un abono, se vuelve a la ficha de su deuda
let editandoEsperado = null; // grupo del ingreso esperado en edición, o null si es nuevo
let ultimaCategoria = { gasto: null, ingreso: null };
let ultimaMoneda = null;
let monedaBasePedida; // al abrir: la moneda de cobro guardada en el movimiento que se edita (undefined = elegir sola)
let ultimaCuenta = null;
let catAbiertas = new Set(); // en Ajustes, las categorías con las subcategorías a la vista
let baseTocada = false; // si la persona ha escrito a mano lo que le costó en la moneda principal
let diaSel = null; // en el Calendario, el día tocado (fecha ISO), o null
let editandoEvento = null; // id de la fecha del calendario en edición, o null si es nueva
let anualTocado = false; // si la persona ha cambiado a mano "Se repite cada año"
let ultimoTipoEvento = 'evento';
let editandoGuardados = false; // en la Compra, si se están quitando artículos guardados
let cuentasSel = []; // en el Resumen, las cuentas tocadas en «Saldo de cada cuenta» (v0.31)
let cuentasVerHasta = 30; // cuántos movimientos de esas cuentas se ven antes de «Ver más»
const VISTAS = ['resumen', 'movimientos', 'historial', 'calendario', 'compra', 'ajustes', 'proyeccion', 'presupuesto', 'fotos'];
let vistaPrevia = 'resumen'; // de dónde se llegó a la Proyección, para volver
let mesesProy = 12; // cuántos meses enseña la Proyección

// ---------- Almacenamiento (solo en este dispositivo) ----------

function cargar() {
  try {
    const raw = localStorage.getItem(CLAVE_DATOS);
    if (raw) {
      const r = C.validarCopia(JSON.parse(raw));
      if (r.ok) return conIconos(r.datos);
      // Hay datos pero no pasan la validación: se aparta una copia antes de que un guardado los pise.
      try { localStorage.setItem(CLAVE_DATOS + '-rescate', raw); } catch (e2) { /* sin sitio */ }
    }
  } catch (e) { /* almacenamiento bloqueado o dañado: empezamos de cero */ }
  return C.datosIniciales();
}

/** La primera vez, pone icono por el nombre a las categorías que no tienen uno propio, y lo guarda. */
function conIconos(d) {
  if (d.iconosAuto) return d;
  d.categorias = C.ponerIconos(d.categorias);
  d.iconosAuto = true;
  try { localStorage.setItem(CLAVE_DATOS, JSON.stringify(d)); } catch (e) { /* se reintenta la próxima vez */ }
  return d;
}

function guardar() {
  try {
    localStorage.setItem(CLAVE_DATOS, JSON.stringify(datos));
    programarSincro();
    return true;
  } catch (e) {
    aviso('No he podido guardar en este móvil. Revisa que no estés en modo privado.');
    return false;
  }
}

// ---------- Utilidades ----------

function añoDeHoy() {
  return C.inicioDelAño(C.claveMes(C.hoyISO()), datos.inicioAño);
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const dinero = (c) => C.formatoMoneda(c, datos.moneda);
// Juan (21/12/2026): en proyección y presupuestos, sin decimales.
const entero = (c, mon = datos.moneda) => C.formatoMoneda(C.aEntero(c), mon);
const enteroEditable = (c) => C.importeEditable(C.aEntero(c));
const nombreCorto = { MXN: 'pesos', CRC: 'colones', USD: 'dólares', EUR: 'euros' };
// Movimientos pasados a la moneda principal (para sumar), con el original guardado aparte.
const enBase = () => C.enMonedaBase(datos.movimientos, datos.moneda);
const categoria = (id) => datos.categorias.find((c) => c.id === id)
  || { id: null, emoji: '❔', nombre: 'Sin categoría', tipo: 'gasto', presupuesto: null };
// "Comida › Supermercado" (o "Sin categoría" si ya no existe).
const rutaDe = (id) => C.textoRuta(datos.categorias, id) || 'Sin categoría';
// Las subcategorías suelen no tener icono: se usa el de su categoría principal.
const emojiDe = (c) => c.emoji || C.rutaCategoria(datos.categorias, c.id).find((x) => x.emoji)?.emoji || '🏷️';
const cuenta = (id) => datos.cuentas.find((c) => c.id === id) || { id: null, nombre: 'Sin cuenta', tipo: null };
const emojiCuenta = (c) => (C.TIPOS_CUENTA[c.tipo] || { emoji: '❔' }).emoji;

let temporizadorAviso;
let accionAviso = null; // lo que hace el botón del aviso (p. ej. «Deshacer»), si lo lleva
function aviso(texto, boton = null) {
  const t = $('#toast');
  t.textContent = texto;
  accionAviso = boton ? boton.hacer : null;
  if (boton) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'toast-boton';
    b.dataset.accion = 'aviso-boton';
    b.textContent = boton.texto;
    t.append(' ', b);
  }
  t.hidden = false;
  clearTimeout(temporizadorAviso);
  temporizadorAviso = setTimeout(() => { t.hidden = true; accionAviso = null; }, boton ? 8000 : 2600);
}

// ---------- Deshacer la última asignación de lo «Sin cuenta» (v0.29) ----------
// Solo se guarda en este móvil, aparte de los datos, y solo ids y la cuenta que tenían (registroAsignacion).
const CLAVE_DESHACER = 'finanzas.deshacer.v1';

function leerDeshacer() {
  try { return JSON.parse(localStorage.getItem(CLAVE_DESHACER) || 'null'); } catch (e) { return null; }
}

function guardarDeshacer(reg) {
  try {
    if (reg) localStorage.setItem(CLAVE_DESHACER, JSON.stringify(reg));
    else localStorage.removeItem(CLAVE_DESHACER);
  } catch (e) { /* sin almacenamiento: solo queda el botón del aviso */ }
}

/** Lo que se puede deshacer ahora: { reg, n, pasos, nombre } o null si no queda nada. */
function pendienteDeshacer() {
  const reg = leerDeshacer();
  const d = C.deshacerAsignacion(datos.movimientos, datos.transferencias, datos.cuentas, reg);
  return d.n || d.pasos ? { reg, n: d.n, pasos: d.pasos, nombre: cuenta(reg.cuenta).nombre } : null;
}

/** Tras asignar lo «Sin cuenta» a `destino`: guarda cómo estaba y avisa con el botón «Deshacer». */
function apuntarAsignacion(movsAntes, transAntes, destino, texto) {
  const reg = C.registroAsignacion(movsAntes, transAntes, datos.movimientos, datos.transferencias, datos.cuentas, destino);
  if (!reg) { aviso(texto); return; }
  guardarDeshacer(reg);
  aviso(texto, { texto: 'Deshacer', hacer: deshacerAsignacion });
}

function deshacerAsignacion() {
  const p = pendienteDeshacer();
  if (!p) { guardarDeshacer(null); aviso('Ya no hay nada que deshacer'); pintar(); return; }
  const d = C.deshacerAsignacion(datos.movimientos, datos.transferencias, datos.cuentas, p.reg);
  const antes = { movimientos: datos.movimientos, transferencias: datos.transferencias };
  datos.movimientos = d.movimientos;
  datos.transferencias = d.transferencias;
  if (!guardar()) { Object.assign(datos, antes); return; }
  guardarDeshacer(null);
  pintar();
  if ($('#dlg-sin-cuenta').open) verSinCuenta();
  aviso(`Deshecho: ${textoCuantos(d.n, d.pasos)} vuelve${d.n + d.pasos === 1 ? '' : 'n'} a «Sin cuenta»`);
}

/** En el Resumen, mientras no se haga otra asignación: deshacer la última, o dejarla así. */
function tarjetaDeshacer() {
  const p = pendienteDeshacer();
  if (!p) return '';
  return `<div class="tarjeta"><h2>↩️ ¿Te equivocaste de cuenta?</h2>
    <p class="explica">Pasaste ${esc(textoCuantos(p.n, p.pasos))} de «Sin cuenta» a «${esc(p.nombre)}». Si no era de ahí, deshazlo y vuelve${p.n + p.pasos === 1 ? '' : 'n'} a «Sin cuenta».</p>
    <div class="acciones">
      <button type="button" class="boton" data-accion="olvidar-deshacer">Está bien así</button>
      <button type="button" class="boton principal" data-accion="deshacer-asignacion">Deshacer</button>
    </div>
  </div>`;
}

function confirmar({ titulo, texto, si = 'Sí', peligro = true, lista = [], soloAceptar = false }) {
  const dlg = $('#dlg-confirmar');
  $('#conf-titulo').textContent = titulo;
  $('#conf-texto').textContent = texto;
  $('#conf-lista').innerHTML = lista.map((l) => `<li>${esc(l)}</li>`).join('');
  $('#conf-lista').hidden = !lista.length;
  $('#conf-no').hidden = soloAceptar;
  const botonSi = $('#conf-si');
  botonSi.textContent = si;
  botonSi.className = 'boton ' + (peligro ? 'peligro' : 'principal');
  return new Promise((resolver) => {
    let hecho = false;
    const terminar = (si) => {
      if (hecho) return;
      hecho = true;
      dlg.removeEventListener('click', alPulsar);
      dlg.removeEventListener('close', alCerrar);
      if (dlg.open) dlg.close();
      resolver(si);
    };
    const alPulsar = (e) => {
      const r = e.target.closest('[data-respuesta]');
      if (r) terminar(r.dataset.respuesta === 'si');
    };
    const alCerrar = () => terminar(false); // Esc o botón atrás: cuenta como "no"
    dlg.addEventListener('click', alPulsar);
    dlg.addEventListener('close', alCerrar);
    dlg.showModal();
  });
}

// ---------- Pintar ----------

function pintar() {
  // En el Historial, el selector de la cabecera pasa de meses a años.
  const porAño = vista === 'historial';
  const unidad = rango ? 'Periodo' : 'Año';
  $('#nombre-mes').textContent = porAño ? (rango ? nombreRango() : C.nombreAño(año)) : C.nombreMes(mes);
  $('#nombre-mes').setAttribute('aria-label', porAño ? 'Volver al año actual' : 'Volver al mes actual');
  $('[data-accion="mes-anterior"]').setAttribute('aria-label', porAño ? `${unidad} anterior` : 'Mes anterior');
  $('[data-accion="mes-siguiente"]').setAttribute('aria-label', porAño ? `${unidad} siguiente` : 'Mes siguiente');
  $('#selector-mes').style.visibility = vista === 'ajustes' || vista === 'compra' || vista === 'proyeccion' || vista === 'presupuesto' || vista === 'fotos' ? 'hidden' : 'visible';
  $('#selector-mes').classList.toggle('anual', porAño);
  $('.fab').hidden = vista === 'ajustes' || vista === 'compra' || vista === 'proyeccion' || vista === 'presupuesto' || vista === 'fotos';
  $('.fab').setAttribute('aria-label', vista === 'calendario' ? 'Apuntar una fecha' : 'Apuntar un movimiento');
  for (const v of VISTAS) {
    $(`#vista-${v}`).hidden = v !== vista;
    const boton = document.querySelector(`.barra [data-vista="${v}"]`);
    if (!boton) continue; // la Proyección no tiene botón abajo: se llega desde el Resumen o el Historial
    if (v === vista) boton.setAttribute('aria-current', 'page');
    else boton.removeAttribute('aria-current');
  }
  if (vista === 'resumen') pintarResumen();
  if (vista === 'movimientos') pintarMovimientos();
  if (vista === 'historial') pintarHistorial();
  if (vista === 'calendario') pintarCalendario();
  if (vista === 'compra') pintarCompra();
  if (vista === 'ajustes') pintarAjustes();
  if (vista === 'proyeccion') pintarProyeccion();
  if (vista === 'presupuesto') pintarPresupuesto();
  if (vista === 'fotos') pintarFotos();
}

function pintarResumen() {
  const { movs, sinConvertir, tasas } = enBase();
  const r = C.resumenMes(movs, mes);
  const filas = C.gastoPorCategoria(movs, mes, datos.categorias);
  const hayMovs = datos.movimientos.some((m) => C.claveMes(m.fecha) === mes);

  // Dinero de hoy: la suma de los saldos de las cuentas, por moneda (sin convertir entre ellas). Sin cuentas, queda lo del mes.
  const saldosHoy = C.saldosPorCuenta(datos.movimientos, datos.cuentas, datos.moneda, datos.transferencias);
  let dineroHoy = null;
  if (saldosHoy.length) {
    const tot = new Map();
    for (const f of saldosHoy) tot.set(f.moneda, (tot.get(f.moneda) || 0) + f.saldo);
    dineroHoy = {
      texto: [...tot].map(([mon, t]) => `${t < 0 ? '−' : ''}${C.formatoMoneda(Math.abs(t), mon)}`).join(' + '),
      neg: tot.size === 1 && [...tot.values()][0] < 0,
    };
    // Con más de una moneda, el total junto en dólares (v0.41).
    if (tot.size > 1) {
      const sd = C.sumaEnDolares(saldosHoy, C.tasasDeTodo(datos.movimientos, datos.transferencias), C.claveMes(C.hoyISO()));
      const sinTasa = [...new Set(sd.fuera.map((f) => C.MONEDAS[f.moneda]?.nombre.toLowerCase() || f.moneda))];
      dineroHoy.usd = `${sd.total < 0 ? '−' : ''}${C.formatoMoneda(Math.abs(sd.total), 'USD')}`;
      dineroHoy.usdNeg = sd.total < 0;
      dineroHoy.sinTasa = sinTasa;
      // Juan (21/12/2026): nada de totales por moneda arriba, todo integrado en dólares.
      dineroHoy.texto = `≈ ${dineroHoy.usd}`;
      dineroHoy.neg = sd.total < 0;
    }
  }

  let html = `
    <div class="tarjeta saldo">
      <div class="etiqueta">${dineroHoy ? 'Tienes hoy' : 'Te queda este mes'}</div>
      <div class="cifra ${(dineroHoy ? dineroHoy.neg : r.saldo < 0) ? 'negativo' : ''}">${esc(dineroHoy ? dineroHoy.texto : dinero(r.saldo))}</div>
      ${dineroHoy && dineroHoy.usd ? `${dineroHoy.sinTasa.length ? `<p class="subtitulo">Sin contar ${esc(listaY(dineroHoy.sinTasa))}: aún no sé el tipo de cambio a dólar.</p>` : ''}` : ''}
      ${dineroHoy ? `<p class="subtitulo">${saldosHoy.some((f) => f.cuenta.id !== null) ? 'Lo que hay ahora en todas tus cuentas' : 'Todo lo que has apuntado hasta hoy'}. Este mes: te queda ${esc(dinero(r.saldo))}</p>` : ''}
      <div class="totales">
        <div><span class="t-etq">Ingresos</span><span class="t-val ingreso">${esc(dinero(r.ingresos))}</span></div>
        <div><span class="t-etq">Gastos</span><span class="t-val gasto">${esc(dinero(r.gastos))}</span></div>
      </div>
    </div>`;
  if (sinConvertir) {
    html += `<p class="subtitulo">${sinConvertir} movimiento${sinConvertir === 1 ? '' : 's'} en otra moneda no entra${sinConvertir === 1 ? '' : 'n'} en los totales porque falta su tipo de cambio.</p>`;
  }
  html += tarjetaDeshacer();
  html += tarjetaEsperado(C.esperadoDelMes(datos.esperados, mes, datos.moneda, tasas, datos.esperadosMes), r.ingresos, tasas);
  html += tarjetaProrrateado(movs, tasas);
  html += tarjetaIrAProyeccion();

  if (!hayMovs && !filas.length) {
    html += `<div class="tarjeta vacio"><span class="grande" aria-hidden="true">🌱</span>
      Aún no hay nada apuntado en ${esc(C.nombreMes(mes).toLowerCase())}.<br>Dale al <strong>+</strong> para apuntar tu primer gasto.</div>`;
  } else {
    html += `<div class="tarjeta"><h2>¿En qué se va?</h2>`;
    if (!filas.length) html += `<p class="subtitulo">Este mes solo hay ingresos.</p>`;
    html += pistaDesglose(filas) + barrasCategorias(filas);
    html += `</div>`;
  }
  const saldos = C.saldosPorCuenta(datos.movimientos, datos.cuentas, datos.moneda, datos.transferencias);
  if (saldos.length) {
    const totales = new Map();
    for (const f of saldos) totales.set(f.moneda, (totales.get(f.moneda) || 0) + f.saldo);
    const cifra = (c, mon) => `${c < 0 ? '−' : ''}${C.formatoMoneda(Math.abs(c), mon)}`;
    const deCuentas = saldos.filter((f) => f.cuenta.id !== null);
    const sinCuenta = saldos.find((f) => f.cuenta.id === null);
    // La selección sigue entre repintados; se olvidan las cuentas que ya no existen.
    cuentasSel = cuentasSel.filter((id) => deCuentas.some((f) => f.cuenta.id === id));
    html += `<div class="tarjeta"><h2>Saldo de cada cuenta</h2>
      <p class="explica">Lo que hay hoy en cada una. Toca una para ver sus movimientos debajo; toca varias para sumarlas en dólares. Si alguna no cuadra con lo que tienes de verdad, ve a Ajustes, toca la cuenta y usa «Poner el saldo de hoy».</p>
      <div class="fichas">`;
    for (const f of deCuentas) {
      const sel = cuentasSel.includes(f.cuenta.id);
      // Una cifra larga se encoge un poco; si aun así no cabe, solo se parte tras el código de moneda («USD», «CRC»).
      const txt = cifra(f.saldo, f.moneda).replace(/^(−?[A-Z]{3}) /, '$1 ');
      html += `
        <button type="button" class="ficha" data-accion="ficha-cuenta" data-id="${esc(f.cuenta.id)}" aria-pressed="${sel}">
          <span class="ficha-nombre"><span aria-hidden="true">${esc(emojiCuenta(f.cuenta))}</span> ${esc(f.cuenta.nombre)}</span>
          <span class="ficha-saldo ${f.saldo < 0 ? 'neg' : ''} ${txt.length > 11 ? 'largo' : ''}">${esc(txt)}</span>
        </button>`;
    }
    html += `</div>`;
    for (const f of deCuentas) {
      if (f.sinConvertir) html += `<p class="subtitulo">${esc(f.cuenta.nombre)}: ${esc(plural(f.sinConvertir, 'movimiento', 'movimientos'))} en otra moneda sin tipo de cambio: no cuenta aún.</p>`;
    }
    if (sinCuenta) html += filaSinCuenta(cifra(sinCuenta.saldo, sinCuenta.moneda), sinCuenta.saldo < 0);
    if (saldos.length > 1) html += `<p class="subtitulo">Total: <strong>${esc(dineroHoy.usd ? dineroHoy.texto : [...totales].map(([mon, t]) => cifra(t, mon)).join(' + '))}</strong></p>`;
    if (cuentasSel.length) html += detalleCuentasSel(deCuentas.filter((f) => cuentasSel.includes(f.cuenta.id)), cifra);
    html += `</div>`;
  }
  html += tarjetaDeudas();
  const cuentas = C.netoPorCuenta(movs, mes, datos.cuentas);
  if (cuentas.length) {
    html += `<div class="tarjeta"><h2>Por cuenta</h2>
      <p class="explica">Lo que se movió este mes en cada una (ingresos − gastos).</p>`;
    for (const f of cuentas) {
      if (f.cuenta.id === null) { html += filaSinCuenta(`${f.neto < 0 ? '−' : '+'}${dinero(Math.abs(f.neto))}`, f.neto < 0); continue; }
      html += `
        <div class="cat-fila">
          <div class="cat-linea">
            <span class="cat-nombre">${esc(emojiCuenta(f.cuenta))} ${esc(f.cuenta.nombre)}</span>
            <span class="cuenta-neto ${f.neto < 0 ? 'gasto' : 'ingreso'}">${f.neto < 0 ? '−' : '+'}${esc(dinero(Math.abs(f.neto)))}</span>
          </div>
        </div>`;
    }
    html += `</div>`;
  }
  $('#vista-resumen').innerHTML = html;
}

/**
 * La fila «Sin cuenta» del Resumen (v0.26): se toca para ver lo que hay sin cuenta (v0.27) y, desde ahí, pasarlo
 * a una cuenta; entonces desaparece.
 */
function filaSinCuenta(importe, negativo) {
  return `
    <button type="button" class="cat-edit" data-accion="ver-sin-cuenta">
      <span class="texto"><span>❔ Sin cuenta</span><br><span class="detalle">Toca para verlos y pasarlos a una cuenta</span></span>
      <span class="importe ${negativo ? 'gasto' : 'ingreso'}">${esc(importe)}</span>
      <span class="flecha" aria-hidden="true">›</span>
    </button>`;
}

/**
 * Debajo de las fichas (v0.31): con varias cuentas tocadas, la suma de sus saldos en dólares; con una en otra
 * moneda, lo que vale en dólares. Luego los movimientos de esas cuentas, más recientes primero.
 */
function detalleCuentasSel(filas, cifra) {
  const tasas = C.tasasDeTodo(datos.movimientos, datos.transferencias);
  const hoy = C.claveMes(C.hoyISO());
  const usd = (c) => cifra(c, 'USD');
  let html = '<div class="fichas-detalle">';
  if (filas.length > 1) {
    const s = C.sumaEnDolares(filas, tasas, hoy);
    const fuera = s.fuera.map((f) => f.cuenta.nombre);
    html += `<p class="fichas-suma">Suma de las seleccionadas: <strong class="${s.total < 0 ? 'gasto' : ''}">${esc(usd(s.total))}</strong></p>`;
    if (fuera.length) {
      const monedas = [...new Set(s.fuera.map((f) => C.MONEDAS[f.moneda]?.nombre.toLowerCase() || f.moneda))];
      html += `<p class="subtitulo aviso-fuera">${esc(listaY(fuera))} no ${fuera.length === 1 ? 'entra' : 'entran'} en la suma: aún no sé el tipo de cambio de ${esc(listaY(monedas))} a dólar. Se sabrá en cuanto apuntes algo en esa moneda con lo que costó, o pases dinero de una cuenta en esa moneda a otra.</p>`;
    }
  } else {
    const f = filas[0];
    if (f.moneda !== 'USD') {
      const v = C.saldoEnDolares(f.saldo, f.moneda, tasas, hoy);
      html += v == null
        ? `<p class="subtitulo">Aún no sé cuánto vale en dólares: falta el tipo de cambio de ${esc(C.MONEDAS[f.moneda]?.nombre.toLowerCase() || f.moneda)} a dólar.</p>`
        : `<p class="fichas-suma">En dólares: <strong class="${v < 0 ? 'gasto' : ''}">≈ ${esc(usd(v))}</strong></p>`;
    }
  }
  const lista = C.movimientosDeCuentas(datos.movimientos, datos.transferencias, filas.map((f) => f.cuenta.id));
  const titulo = filas.length === 1 ? `Movimientos de ${filas[0].cuenta.nombre}` : `Movimientos de las ${filas.length} seleccionadas`;
  html += `<h3 class="fichas-titulo">${esc(titulo)}</h3>`;
  if (!lista.length) html += '<p class="subtitulo">Todavía no hay nada apuntado aquí.</p>';
  else {
    html += htmlListaMovs(lista.slice(0, cuentasVerHasta));
    if (lista.length > cuentasVerHasta) {
      html += `<button type="button" class="boton-linea" data-accion="fichas-ver-mas">Ver más (${esc(plural(lista.length - cuentasVerHasta, 'queda', 'quedan'))})</button>`;
    }
  }
  html += '<button type="button" class="boton-linea" data-accion="fichas-limpiar">Quitar la selección</button></div>';
  return html;
}

/** "a", "a y b", "a, b y c". */
function listaY(xs) {
  return xs.length < 2 ? (xs[0] || '') : `${xs.slice(0, -1).join(', ')} y ${xs[xs.length - 1]}`;
}

/** Tocar una ficha la añade a la selección o, si ya estaba, la quita. */
function tocarFicha(id) {
  const y = window.scrollY;
  cuentasSel = cuentasSel.includes(id) ? cuentasSel.filter((x) => x !== id) : [...cuentasSel, id];
  cuentasVerHasta = 30;
  pintarResumen();
  window.scrollTo(0, y);
}

/** Ingreso mensual prorrateado del año: lo real que ya entró más lo esperado, entre 12 (v0.42). Nada si no hay ingresos. */
function tarjetaProrrateado(movs, tasas) {
  const hoy = C.hoyISO();
  const p = C.ingresoProrrateado(movs, datos.esperados, añoDeHoy(), hoy, datos.moneda, tasas, datos.esperadosMes);
  if (!p.total) return '';
  return `
    <div class="tarjeta">
      <h2>Ingreso mensual del año (${esc(C.nombreAño(añoDeHoy()))})</h2>
      <div class="cifra">${esc(entero(p.mensual))}</div>
      <p class="explica">Lo que ya ha entrado este año (${esc(entero(p.real))}) más lo que esperas que entre (${esc(entero(p.esperado))}), repartido entre los 12 meses.${p.sinTasa ? ' Hay algo esperado en otra moneda que no suma porque aún no sé su tipo de cambio.' : ''}</p>
    </div>`;
}

/** Esperado frente a real del mes, en el Resumen. Nada si no hay ingreso esperado ese mes. */
function tarjetaEsperado(e, real, tasas) {
  if (!e.lineas.length) return '';
  const hoy = C.claveMes(C.hoyISO());
  const dif = real - e.total;
  const pct = e.total ? Math.min(100, Math.round((real / e.total) * 100)) : 100;
  const nota = dif >= 0
    ? (dif ? `${dinero(dif)} más de lo esperado` : 'Justo lo esperado')
    : (mes > hoy ? 'Este mes aún no ha llegado' : `Faltan ${dinero(-dif)} para lo esperado`);
  // Cada fuente: lo esperado y, si tiene categoría, lo que entró en ella (en su moneda).
  const lineas = e.lineas.map((l) => {
    let txt = `${l.nombre}: esperado ${C.formatoMoneda(l.importe, l.moneda)}${l.moneda !== datos.moneda && l.enBase != null ? ` (≈ ${dinero(l.enBase)})` : ''}`;
    if (l.categoria) {
      const otras = e.lineas.filter((x) => x.grupo !== l.grupo).map((x) => x.categoria);
      const rl = C.realDeCategoria(datos.movimientos, mes, datos.categorias, l.categoria, l.moneda, tasas, otras);
      txt += ` · real ${C.formatoMoneda(rl.total, l.moneda)}`;
    }
    return txt;
  });
  return `
    <div class="tarjeta">
      <h2>Ingreso esperado (todo)</h2>
      <div class="totales">
        <div><span class="t-etq">Esperado</span><span class="t-val">${esc(dinero(e.total))}</span></div>
        <div><span class="t-etq">Real</span><span class="t-val ingreso">${esc(dinero(real))}</span></div>
      </div>
      <div class="barra-fondo"><div class="barra-relleno ing" style="width:${pct}%"></div></div>
      <p class="nota-esperado ${dif < 0 && mes <= hoy ? 'falta' : ''}">${esc(nota)}</p>
      <p class="explica">${lineas.map(esc).join('<br>')}${e.sinTasa ? '<br>Hay algo en otra moneda que no suma porque aún no sé su tipo de cambio.' : ''}</p>
    </div>`;
}

/**
 * Barras de gasto por categoría (las de gastoPorCategoria), con la nota del presupuesto si lo hay. Las que tienen
 * subcategorías se despliegan al tocarlas y enseñan el desglose (`padre`: la de arriba, en el desglose).
 */
function barrasCategorias(filas, padre = null) {
  let html = '';
  for (const f of filas) {
    const pct = Math.min(100, Math.round(f.fraccion * 100));
    let clase = '';
    let nota = '';
    if (f.presupuesto != null) {
      if (f.restante < 0) { clase = 'pasado'; nota = `Te has pasado ${entero(-f.restante)} de ${entero(f.presupuesto)}`; }
      else {
        if (f.fraccion >= 0.8) clase = 'cerca';
        nota = `Quedan ${entero(f.restante)} de ${entero(f.presupuesto)}`;
      }
    }
    const conHijos = f.hijos && f.hijos.length > 0;
    const icono = f.sinSub || (padre && !f.categoria.emoji) ? '' : `${f.categoria.emoji} `;
    const deQue = f.presupuesto != null ? 'del presupuesto' : padre ? `de lo gastado en ${padre.nombre}` : 'del mayor gasto';
    const cuerpo = `
        <div class="cat-linea">
          <span class="cat-nombre">${conHijos ? '<span class="desplegar" aria-hidden="true">›</span>' : ''}${esc(icono)}${esc(f.categoria.nombre)}</span>
          <span class="cat-importe">${esc(dinero(f.gastado))}</span>
        </div>
        <div class="barra-fondo" role="img" aria-label="${esc(`${pct}% ${deQue}`)}">
          <div class="barra-relleno ${clase}" style="width:${pct}%"></div>
        </div>
        ${nota ? `<div class="cat-nota ${clase === 'pasado' ? 'pasado' : ''}">${esc(nota)}</div>` : ''}`;
    html += conHijos
      ? `<details class="cat-fila"><summary>${cuerpo}</summary><div class="desglose">${barrasCategorias(f.hijos, f.categoria)}</div></details>`
      : `<div class="cat-fila">${cuerpo}</div>`;
  }
  return html;
}

const pistaDesglose = (filas) => (filas.some((f) => f.hijos.length)
  ? '<p class="explica">Toca una categoría con › para ver en qué se fue por dentro.</p>' : '');

// ---------- Buscar en Movimientos (v0.30) ----------
// El buscador vive fijo en index.html (no se repinta: así no se pierde lo que se está escribiendo). Mientras está
// abierto y tiene algo puesto, la lista de abajo enseña lo encontrado en todos los meses en vez del mes.

function filtroBuscador() {
  const v = (id) => $(id).value.trim();
  return {
    cantidad: C.parseImporte(v('#bus-cantidad')),
    cantidadHasta: C.parseImporte(v('#bus-cantidad-hasta')),
    cuenta: $('#bus-cuenta').value,
    desde: v('#bus-desde'),
    hasta: v('#bus-hasta'),
    categoria: $('#bus-categoria').value,
    tipo: $('#bus-tipo').value,
    texto: v('#bus-texto'),
    etiqueta: $('#bus-etiqueta').value,
  };
}

/** Rellena las listas de cuentas y categorías del buscador con las de ahora, sin perder lo elegido si sigue. */
function opcionesBuscador() {
  const cuentaAntes = $('#bus-cuenta').value;
  const catAntes = $('#bus-categoria').value;
  const op = (v, t) => `<option value="${esc(v)}">${esc(t)}</option>`;
  $('#bus-cuenta').innerHTML = op('', 'Todas')
    + datos.cuentas.map((c) => op(c.id, c.nombre)).join('')
    + op(C.FILTRO_SIN_CUENTA, 'Sin cuenta');
  const grupo = (tipo, titulo) => {
    const filas = C.ordenArbol(datos.categorias, tipo);
    if (!filas.length) return '';
    return `<optgroup label="${titulo}">${filas.map(({ categoria: c, nivel }) => op(c.id, `${'   '.repeat(nivel - 1)}${c.nombre}`)).join('')}</optgroup>`;
  };
  $('#bus-categoria').innerHTML = op('', 'Todas') + grupo('gasto', 'De gasto') + grupo('ingreso', 'De ingreso');
  const etqAntes = $('#bus-etiqueta').value;
  const etqs = C.todasLasEtiquetas(datos.movimientos);
  $('#bus-etiqueta').innerHTML = op('', 'Todas') + etqs.map((e) => op(e, e)).join('');
  $('#bus-etiqueta').value = etqAntes;
  if ($('#bus-etiqueta').value !== etqAntes) $('#bus-etiqueta').value = '';
  $('#bus-cuenta').value = cuentaAntes;
  if ($('#bus-cuenta').value !== cuentaAntes) $('#bus-cuenta').value = '';
  $('#bus-categoria').value = catAntes;
  if ($('#bus-categoria').value !== catAntes) $('#bus-categoria').value = '';
}

function pintarBusqueda() {
  const f = filtroBuscador();
  const activo = $('#buscador').open && C.filtroActivo(f);
  $('#bus-cuantos').textContent = activo ? '' : 'Rellena alguna casilla para buscar.';
  if (!activo) return false;
  const lista = C.buscarMovimientos(datos.movimientos, datos.transferencias, datos.cuentas, datos.categorias, f);
  $('#bus-cuantos').textContent = lista.length
    ? `${plural(lista.length, 'encontrado', 'encontrados')}${lista.length > 1 ? ', de más reciente a más antiguo' : ''}.`
    : 'No hay ninguno con todo eso.';
  $('#movs-lista').innerHTML = lista.length
    ? `<h2 class="bus-titulo">Lo encontrado</h2>${htmlListaMovs(lista)}`
    : `<div class="tarjeta vacio"><span class="grande" aria-hidden="true">🔎</span>
      No encuentro ningún movimiento con todo eso. Prueba a quitar alguna casilla o a poner un rango de cantidad.</div>`;
  return true;
}

function limpiarBuscador() {
  $('#form-buscar').reset();
  pintarMovimientos();
}

function pintarMovimientos() {
  opcionesBuscador();
  if (pintarBusqueda()) return;
  // Gastos, ingresos y transferencias del mes juntos, por día (las transferencias llevan `esTrans`).
  const lista = [...C.movimientosDelMes(datos.movimientos, mes), ...C.transferenciasDelMes(datos.transferencias, mes).map((t) => ({ ...t, esTrans: true }))]
    .sort((x, y) => (y.fecha.localeCompare(x.fecha)) || ((y.creado || 0) - (x.creado || 0)));
  if (!lista.length) {
    $('#movs-lista').innerHTML = `<div class="tarjeta vacio"><span class="grande" aria-hidden="true">📭</span>
      No hay movimientos en ${esc(C.nombreMes(mes).toLowerCase())}.</div>`;
    return;
  }
  $('#movs-lista').innerHTML = '<button type="button" class="boton-linea" data-accion="sel-abrir-mes">Seleccionar varios…</button>'
    + htmlListaMovs(lista);
}

/** La lista de Movimientos, agrupada por día: tocar uno lo abre para editarlo. */
function htmlListaMovs(lista) {
  const tasas = C.tasasImplicitas(datos.movimientos);
  let html = '';
  let diaActual = '';
  for (const m of lista) {
    if (m.fecha !== diaActual) {
      if (diaActual) html += `</ul>`;
      diaActual = m.fecha;
      html += `<h3 class="dia">${esc(C.fechaDMA(m.fecha))}</h3><ul class="lista">`;
    }
    if (m.esTrans) { html += filaTransferencia(m); continue; }
    const c = categoria(m.categoria);
    const signo = m.tipo === 'ingreso' ? '+' : '−';
    const moneda = m.moneda || datos.moneda;
    const otraMoneda = moneda !== datos.moneda;
    const enPrincipal = otraMoneda ? C.valorEn(m, datos.moneda, tasas) : null;
    const ruta = c.id ? rutaDe(c.id) : c.nombre;
    let detalle = m.nota ? ruta : (m.tipo === 'ingreso' ? 'Ingreso' : 'Gasto');
    detalle += ` · ${cuenta(m.cuenta).nombre}`;
    if (otraMoneda && m.importeBase && enPrincipal != null) detalle += ` · ${dinero(enPrincipal)}`;
    if ((m.etiquetas || []).length) detalle += ` · ${m.etiquetas.map((e) => `#${e}`).join(' ')}`;
    html += `<li><button type="button" class="mov" data-accion="editar-mov" data-id="${esc(m.id)}">
      <span class="emoji" aria-hidden="true">${esc(c.id ? emojiDe(c) : c.emoji)}</span>
      <span class="texto">
        <span class="titulo">${esc(m.nota || ruta)}</span>
        <span class="detalle">${esc(detalle)}</span>
      </span>
      <span class="importe ${m.tipo}">${signo}${esc(C.formatoMoneda(m.importe, moneda))}</span>
    </button></li>`;
  }
  html += `</ul>`;
  return html;
}

/** Una transferencia en la lista: "A → B", con lo que sale y, si es otra moneda, lo que llega. */
function filaTransferencia(t) {
  const importe = t.monedaSale === t.monedaLlega && t.sale === t.llega
    ? C.formatoMoneda(t.sale, t.monedaSale)
    : `${C.formatoMoneda(t.sale, t.monedaSale)} → ${C.formatoMoneda(t.llega, t.monedaLlega)}`;
  return `<li><button type="button" class="mov transferencia" data-accion="editar-trans" data-id="${esc(t.id)}">
      <span class="emoji" aria-hidden="true">🔁</span>
      <span class="texto">
        <span class="titulo">${esc(`${cuenta(t.desde).nombre} → ${cuenta(t.hacia).nombre}`)}</span>
        <span class="detalle">${esc(t.nota ? `Entre cuentas · ${t.nota}` : 'Entre cuentas')}</span>
      </span>
      <span class="importe trans">${esc(importe)}</span>
    </button></li>`;
}

/** Los meses que se ven en el Historial: el rango elegido o los 12 del año. */
function mesesDelPeriodo() {
  return rango ? C.mesesEntre(rango.desde, rango.hasta) : C.mesesDelAño(año);
}

function nombreRango() {
  const c = C.mesesEntre(rango.desde, rango.hasta);
  const corto = (k) => `${C.nombreMes(k).slice(0, 3)} ${k.slice(2, 4)}`;
  return c.length === 1 ? C.nombreMes(c[0]) : `${corto(c[0])} – ${corto(c[c.length - 1])}`;
}

/** Elegir qué meses ver en el Historial: desde/hasta, atajos y volver al año. */
function selectorPeriodo() {
  const claves = mesesDelPeriodo();
  const hoy = C.claveMes(C.hoyISO());
  const primero = datos.movimientos.reduce((min, m) => (m.fecha < min ? m.fecha : min), `${hoy}-01`);
  const desde = [C.claveMes(primero), claves[0]].sort()[0];
  const hasta = [C.moverMes(hoy, 12), claves[claves.length - 1]].sort().pop();
  const hastaOpc = [];
  for (let k = desde; k <= hasta; k = C.moverMes(k, 1)) hastaOpc.push(k);
  const op = (sel) => hastaOpc.map((k) => `<option value="${k}" ${k === sel ? 'selected' : ''}>${esc(C.nombreMes(k))}</option>`).join('');
  return `<div class="tarjeta periodo">
    <h2>Qué meses ver</h2>
    <div class="periodo-campos">
      <label>Desde<select id="per-desde">${op(claves[0])}</select></label>
      <label>Hasta<select id="per-hasta">${op(claves[claves.length - 1])}</select></label>
    </div>
    <div class="periodo-atajos">
      <button type="button" class="boton-linea" data-accion="periodo-ultimos" data-n="1">Este mes</button>
      <button type="button" class="boton-linea" data-accion="periodo-ultimos" data-n="3">3 meses</button>
      <button type="button" class="boton-linea" data-accion="periodo-ultimos" data-n="6">6 meses</button>
      ${rango ? '<button type="button" class="boton-linea" data-accion="periodo-año">Año completo</button>' : ''}
    </div>
  </div>`;
}

function moverPeriodo(sentido) {
  if (!rango) { año = C.moverMes(año, 12 * sentido); return; }
  const n = C.mesesEntre(rango.desde, rango.hasta).length;
  rango = { desde: C.moverMes(rango.desde, n * sentido), hasta: C.moverMes(rango.hasta, n * sentido) };
}

function pintarHistorial() {
  const { movs, tasas } = enBase();
  const hoy = C.claveMes(C.hoyISO());
  const periodo = mesesDelPeriodo();
  const r = C.resumenAño(movs, periodo);
  // Los que no se pudieron pasar a la moneda principal, solo de este periodo.
  const enPeriodo = new Set(periodo);
  const sinConvertir = datos.movimientos.filter((m) => enPeriodo.has(C.claveMes(m.fecha))).length - r.n;
  const cabecera = selectorPeriodo();
  const cuando = rango ? 'en este periodo' : 'en el año';
  const desgloseMonedas = (porMoneda) => {
    const monedas = Object.keys(porMoneda);
    return monedas.length > 1 || (monedas.length === 1 && monedas[0] !== datos.moneda)
      ? monedas.map((mo) => C.formatoMoneda(porMoneda[mo], mo)).join(' + ')
      : '';
  };
  if (!r.n && !sinConvertir) {
    $('#vista-historial').innerHTML = cabecera + `<div class="tarjeta vacio"><span class="grande" aria-hidden="true">📈</span>
      ${datos.movimientos.length
        ? `No hay nada apuntado en ${esc(rango ? nombreRango() : C.nombreAño(año))}.<br>Usa las flechas de arriba para ver otro ${rango ? 'periodo' : 'año'}.`
        : 'Cuando apuntes movimientos, aquí verás tus ingresos y gastos del año, mes a mes.'}</div>`
      + tarjetaIrAProyeccion()
      + (datos.esperados.length ? tablaEsperado(movs, tasas, hoy, periodo) : '');
    return;
  }
  const desgloseAño = desgloseMonedas(r.ingresosPorMoneda);
  let html = cabecera + `
    <div class="tarjeta saldo">
      <div class="etiqueta">${r.saldo >= 0 ? 'Sobró' : 'Faltó'} ${cuando}</div>
      <div class="cifra ${r.saldo < 0 ? 'negativo' : ''}">${esc(dinero(Math.abs(r.saldo)))}</div>
      <div class="totales">
        <div><span class="t-etq">Ingresos</span><span class="t-val ingreso">${esc(dinero(r.ingresos))}</span></div>
        <div><span class="t-etq">Gastos</span><span class="t-val gasto">${esc(dinero(r.gastos))}</span></div>
      </div>
      ${desgloseAño ? `<p class="desglose-anio">Ingresos: ${esc(desgloseAño)}</p>` : ''}
    </div>`;
  if (sinConvertir) {
    html += `<p class="subtitulo">${sinConvertir} movimiento${sinConvertir === 1 ? '' : 's'} en otra moneda no se cuentan porque falta su tipo de cambio.</p>`;
  }
  html += tarjetaIrAProyeccion();
  // Las que tienen presupuesto se comparan con lo presupuestado en esos meses (la suma del de cada mes, v0.40).
  const filas = C.gastoPorCategoria(movs, periodo, datos.categorias);
  const conPres = filas.some((f) => f.presupuesto != null || f.hijos.some((h) => h.presupuesto != null));
  if (filas.length) {
    html += `<div class="tarjeta"><h2>¿En qué se fue ${rango ? 'en estos meses' : 'en el año'}?</h2>
      ${conPres ? `<p class="explica">Las que tienen presupuesto se comparan con lo presupuestado en ${periodo.length === 1 ? 'ese mes' : `esos ${periodo.length} meses`}.</p>` : ''}
      ${pistaDesglose(filas)}${barrasCategorias(filas)}</div>`;
  }

  const etqStats = C.estadisticaEtiquetas(movs.filter((m) => enPeriodo.has(C.claveMes(m.fecha))));
  if (etqStats.length) {
    const maxE = Math.max(1, ...etqStats.map((f) => f.gastos));
    html += `<div class="tarjeta"><h2>Por etiquetas</h2>
      <p class="explica">Toca una etiqueta para ver sus movimientos. Si un movimiento lleva dos, cuenta entero en cada una.</p>`;
    for (const f of etqStats) {
      const pct = Math.round((f.gastos / maxE) * 100);
      html += `<button type="button" class="cat-fila" data-accion="ver-etiqueta" data-etiqueta="${esc(f.nombre)}">
        <div class="cat-linea"><span class="cat-nombre">#${esc(f.nombre)} · ${f.n}</span>
        <span class="cat-importe">${esc(dinero(f.gastos))}${f.ingresos ? ` · +${esc(dinero(f.ingresos))}` : ''}</span></div>
        <div class="barra-fondo"><div class="barra-relleno" style="width:${pct}%"></div></div></button>`;
    }
    html += `</div>`;
  }

  const maximo = Math.max(1, ...r.meses.map((f) => Math.max(f.ingresos, f.gastos)));
  const pct = (v) => Math.round((v / maximo) * 100);
  html += `<div class="tarjeta"><h2>Mes a mes</h2>
    <div class="leyenda"><span><i style="background:var(--ingreso)"></i>Ingresos</span><span><i style="background:var(--gasto)"></i>Gastos</span></div>`;
  for (const f of r.meses) {
    const desglose = desgloseMonedas(f.ingresosPorMoneda);
    const pieMes = f.n
      ? `${f.saldo >= 0 ? 'Sobró' : 'Faltó'} ${dinero(Math.abs(f.saldo))}`
      : (f.clave > hoy ? 'Todavía no ha llegado' : 'Sin movimientos');
    html += `
      <div class="hist-fila ${f.n ? '' : 'vacia'}">
        <span class="hist-mes">${esc(C.nombreMes(f.clave).slice(0, 3))} ${esc(f.clave.slice(2, 4))}</span>
        <div class="hist-linea"><div class="barra-fondo"><div class="barra-relleno ing" style="width:${pct(f.ingresos)}%"></div></div><span class="cifra-p">${f.n ? esc(dinero(f.ingresos)) : ''}</span></div>
        <div class="hist-linea"><div class="barra-fondo"><div class="barra-relleno gas" style="width:${pct(f.gastos)}%"></div></div><span class="cifra-p">${f.n ? esc(dinero(f.gastos)) : ''}</span></div>
        ${desglose ? `<span class="hist-desglose">Ingresos: ${esc(desglose)}</span>` : ''}
        <span class="hist-saldo">${esc(pieMes)}</span>
      </div>`;
  }
  html += `</div>`;
  html += tablaEsperado(movs, tasas, hoy, periodo);
  const tipos = C.tiposDeCambioPorMes(tasas, datos.moneda, periodo[periodo.length - 1], periodo.length);
  if (tipos.length) {
    html += `<div class="tarjeta"><h2>Tipo de cambio de cada mes</h2>
      <p class="explica">Sale de lo que de verdad te cobraron en tus movimientos en otra moneda.</p>`;
    for (const t of tipos) {
      html += `<h3 class="grupo-titulo">${esc(C.MONEDAS[t.moneda].nombre)}</h3><table class="tabla-tc"><tbody>`;
      // En el orden del año, como las barras.
      for (const f of [...t.meses].reverse()) html += `<tr><td>${esc(C.nombreMes(f.clave))}</td><td>${esc(C.textoTipoDeCambio(t.moneda, datos.moneda, f.valor))}</td></tr>`;
      html += `</tbody></table>`;
    }
    html += `</div>`;
  }
  $('#vista-historial').innerHTML = html;
}

/**
 * Esperado frente a real de cada mes del año, en el Historial: una tabla con todo y otra por cada fuente que tiene
 * categoría (en su moneda).
 */
function tablaEsperado(movs, tasas, hoy, periodo) {
  const r = C.esperadoVsReal(movs, datos.esperados, periodo, datos.moneda, tasas, datos.esperadosMes);
  if (!r.hayAlguno) {
    return `<div class="tarjeta"><h2>Esperado y real</h2>
      <p class="explica">Pon cuánto esperas ingresar al mes y aquí lo verás junto a lo que de verdad entró, mes a mes.</p>
      <button type="button" class="boton-linea" data-accion="nuevo-esperado">+ Poner ingreso esperado</button></div>`;
  }
  let html = tablaEsperadoReal('Esperado y real: todo', r.meses, hoy, datos.moneda,
    'Todos tus ingresos frente a todo lo que esperabas. Los meses que aún no han llegado solo muestran lo esperado. Para poner otra cantidad en un mes, toca el ingreso en Ajustes.');
  const grupos = [...new Set(C.lineasEsperadas(datos.esperados, hoy).map((e) => e.grupo))];
  for (const g of grupos) {
    const rl = C.esperadoVsRealDeLinea(datos.movimientos, datos.esperados, g, periodo, tasas, datos.esperadosMes, datos.categorias, hoy);
    if (!rl || !rl.hayAlguno) continue;
    html += tablaEsperadoReal(`Esperado y real: ${rl.nombre}`, rl.meses, hoy, rl.moneda,
      `Solo lo apuntado en ${C.textoRuta(datos.categorias, rl.categoria) || 'su categoría'}, en ${nombreCorto[rl.moneda] || rl.moneda}.`);
  }
  return html;
}

function tablaEsperadoReal(titulo, meses, hoy, moneda, explica) {
  const din = (c) => C.formatoMoneda(c, moneda);
  const mesCorto = (k) => `${esc(C.nombreMes(k).slice(0, 3))} ${esc(k.slice(2, 4))}`;
  const conSigno = (v) => `<span class="${v < 0 ? 'gasto' : 'ingreso'}">${v < 0 ? '−' : '+'}${esc(din(Math.abs(v)))}</span>`;
  const r = { meses };
  let filas = '';
  let tEsp = 0;
  let tReal = 0;
  for (const f of r.meses) {
    if (!f.hayEsperado) {
      filas += `<tr class="vacia"><td>${mesCorto(f.clave)}</td><td>—</td><td>${f.real ? esc(din(f.real)) : '—'}</td><td></td></tr>`;
      continue;
    }
    const futuro = f.clave > hoy;
    if (!futuro) { tEsp += f.esperado; tReal += f.real; }
    filas += `<tr class="${futuro ? 'futuro' : ''}"><td>${mesCorto(f.clave)}</td><td>${esc(din(f.esperado))}${f.sinTasa ? '*' : ''}</td><td>${futuro ? '' : esc(din(f.real))}</td><td>${futuro ? '' : conSigno(f.diferencia)}</td></tr>`;
  }
  const hayTasa = r.meses.some((f) => f.sinTasa);
  const todo = C.totalesDelPeriodo(meses, hoy);
  const cual = rango ? 'periodo' : 'año';
  return `<div class="tarjeta"><h2>${esc(titulo)}</h2>
    <p class="explica">${esc(explica)}</p>
    <table class="tabla-esperado">
      <thead><tr><th></th><th>Esperado</th><th>Real</th><th>Diferencia</th></tr></thead>
      <tbody>${filas}</tbody>
      <tfoot><tr><td>Hasta hoy</td><td>${esc(din(tEsp))}</td><td>${esc(din(tReal))}</td><td>${conSigno(tReal - tEsp)}</td></tr>
      <tr><td>Todo el ${cual}</td><td>${esc(din(todo.esperado))}</td><td>${esc(din(todo.conPendiente))}</td><td>${conSigno(todo.conPendiente - todo.esperado)}</td></tr></tfoot>
    </table>
    <p class="explica">«Hasta hoy» cuenta solo los meses que ya pasaron o están en curso y tienen algo esperado. «Todo el ${cual}»: en Esperado, lo de todos los meses; en Real, lo que ya entró más lo esperado de los meses que no han pasado.${hayTasa ? ' * Hay algo en otra moneda que no suma porque aún no sé su tipo de cambio.' : ''}</p>
  </div>`;
}

function pintarAjustes() {
  const opciones = Object.entries(C.MONEDAS)
    .map(([cod, m]) => `<option value="${cod}" ${cod === datos.moneda ? 'selected' : ''}>${esc(m.nombre)} (${cod})</option>`)
    .join('');
  const opcionesMes = Array.from({ length: 12 }, (_, i) => i + 1)
    .map((n) => `<option value="${n}" ${n === datos.inicioAño ? 'selected' : ''}>${esc(C.nombreMes(`2000-${String(n).padStart(2, '0')}`).slice(0, -5))}</option>`)
    .join('');
  // En árbol: las subcategorías, con sangría debajo de la suya. Las "Sin colocar" van aparte (salvo que tengan
  // subcategorías, que entonces se quedan en el árbol para no esconderlas).
  const sinColocar = new Set(datos.sinColocar || []);
  const usos = new Map();
  for (const m of datos.movimientos) usos.set(m.categoria, (usos.get(m.categoria) || 0) + 1);
  const botonCat = (c, nivel, detalle = '') => `
    <button type="button" class="cat-edit nivel-${nivel}" data-accion="editar-cat" data-id="${esc(c.id)}">
      <span class="emoji" aria-hidden="true">${esc(c.emoji || (nivel > 1 ? '·' : ''))}</span>
      <span class="texto">${esc(c.nombre)}${textoPresupuesto(c)}${detalle}</span>
      <span class="flecha" aria-hidden="true">›</span>
    </button>`;
  // El habitual y, si los hay, cuántos meses llevan una cantidad propia (v0.40).
  const textoPresupuesto = (c) => {
    const n = c.tipo === 'gasto' && c.presupuestoMes ? Object.keys(c.presupuestoMes).length : 0;
    if (!c.presupuesto && !n) return '';
    const distintos = n ? `${n} ${n === 1 ? 'mes distinto' : 'meses distintos'}` : '';
    return `<br><span class="detalle">${c.presupuesto ? `Presupuesto: ${esc(entero(c.presupuesto))} al mes${n ? ` · ${distintos}` : ''}` : `Presupuesto solo en ${n === 1 ? 'un mes' : `${n} meses`}`}</span>`;
  };
  const suelta = (c) => sinColocar.has(c.id) && !c.archivada && !C.hijasDe(datos.categorias, c.id).length;
  // Las que tienen subcategorías llevan un › para abrirlas o cerrarlas; de entrada, cerradas (solo las principales).
  const grupo = (tipo) => {
    const filas = C.ordenArbol(datos.categorias, tipo).filter(({ categoria: c }) => !suelta(c) && !c.archivada);
    const ids = new Set(filas.map((f) => f.categoria.id));
    const html = filas
      .filter(({ categoria: c }) => C.rutaCategoria(datos.categorias, c.id).slice(0, -1).every((a) => catAbiertas.has(a.id)))
      .map(({ categoria: c, nivel }) => {
        const n = C.hijasDe(datos.categorias, c.id).filter((h) => ids.has(h.id)).length;
        const abierta = catAbiertas.has(c.id);
        const plegar = n ? `<button type="button" class="plegar${abierta ? ' abierta' : ''}" data-accion="plegar-cat" data-id="${esc(c.id)}"
            aria-expanded="${abierta}" aria-label="${esc(`${abierta ? 'Cerrar' : 'Ver'} las ${n} de ${c.nombre}`)}">›</button>` : '<span class="plegar"></span>';
        return `<div class="cat-fila-aj nivel-${nivel}">${plegar}${botonCat(c, nivel, n && !abierta ? `<br><span class="detalle">${esc(plural(n, 'subcategoría', 'subcategorías'))}</span>` : '')}</div>`;
      }).join('');
    return html || '<p class="subtitulo">Ninguna.</p>';
  };
  const hayArbol = datos.categorias.some((c) => c.padre);
  const sueltas = datos.categorias.filter(suelta);
  const tarjetaSueltas = sueltas.length ? `
    <div class="tarjeta sin-colocar">
      <h2>Sin colocar (${sueltas.length})</h2>
      <p class="explica">Venían de antes, tienen movimientos y no estaban en tu lista. Toca una para meterla dentro de otra o para pasar sus movimientos a otra. Cuando la guardes, sale de aquí.</p>
      ${sueltas.map((c) => botonCat(c, 1, `<br><span class="detalle">${c.tipo === 'ingreso' ? 'De ingreso' : 'De gasto'} · ${esc(plural(usos.get(c.id) || 0, 'movimiento', 'movimientos'))}</span>`)).join('')}
    </div>` : '';
  const archivadas = datos.categorias.filter((c) => c.archivada);
  const tarjetaArchivadas = archivadas.length ? `
    <div class="tarjeta">
      <h2>Archivadas (${archivadas.length})</h2>
      <p class="explica">Ya no salen al apuntar un movimiento nuevo, pero sus movimientos siguen en el historial. Toca una para desarchivarla.</p>
      ${archivadas.map((c) => botonCat(c, 1, `<br><span class="detalle">${c.tipo === 'ingreso' ? 'De ingreso' : 'De gasto'} · ${esc(plural(usos.get(c.id) || 0, 'movimiento', 'movimientos'))}</span>`)).join('')}
    </div>` : '';
  const listaCuentas = datos.cuentas.map((c) => `
    <button type="button" class="cat-edit" data-accion="editar-cuenta" data-id="${esc(c.id)}">
      <span class="emoji" aria-hidden="true">${esc(emojiCuenta(c))}</span>
      <span class="texto">${esc(c.nombre)}<br><span class="detalle">${esc(C.TIPOS_CUENTA[c.tipo].nombre)}</span></span>
      <span class="flecha" aria-hidden="true">›</span>
    </button>`).join('') || '<p class="subtitulo">Ninguna.</p>';
  const hoy = C.claveMes(C.hoyISO());
  const listaEsperados = C.lineasEsperadas(datos.esperados, hoy).map((e) => `
    <button type="button" class="cat-edit" data-accion="editar-esperado" data-id="${esc(e.grupo)}">
      <span class="emoji" aria-hidden="true">📥</span>
      <span class="texto">${esc(e.nombre)}<br><span class="detalle">${e.importe ? `${esc(C.formatoMoneda(e.importe, e.moneda))} al mes` : `En ${esc(e.moneda)}, cada mes distinto`}${e.desde > hoy ? ` · desde ${esc(C.nombreMes(e.desde).toLowerCase())}` : ''}</span></span>
      <span class="flecha" aria-hidden="true">›</span>
    </button>`).join('') || '<p class="subtitulo">Ninguno todavía.</p>';

  $('#vista-ajustes').innerHTML = `
    <div class="tarjeta">
      <h2>Moneda principal</h2>
      <p class="explica">Los totales, los presupuestos y el historial se ven en esta moneda. Cada movimiento se apunta en la moneda en que se pagó.</p>
      <div class="ajuste">
        <label for="moneda">Ver totales en</label>
        <select id="moneda">${opciones}</select>
      </div>
    </div>
    <div class="tarjeta">
      <h2>Tipo de cambio fijo</h2>
      <p class="explica">Para cuando no has apuntado ningún gasto ni paso entre cuentas que muestre el cambio. Cada cambio vale desde el mes que le pones hasta el siguiente que añadas, así que poner uno nuevo no toca los meses anteriores. Si hay un cambio sacado de lo apuntado, manda ese.</p>
      ${Object.keys(C.MONEDAS).filter((m) => m !== datos.moneda).map((m) => {
        const porMes = datos.cambiosFijos?.[`${m}>${datos.moneda}`] || {};
        const filas = Object.keys(porMes).sort().reverse().map((k) => `
        <div class="ajuste"><span>${k === '1900-01' ? 'Desde siempre' : `Desde ${esc(C.nombreMes(k))}`}: ${esc(String(porMes[k]))}</span>
          <button type="button" class="boton" data-accion="quitar-cambio" data-moneda="${m}" data-mes="${k}">Quitar</button></div>`).join('');
        return `
      <h3>1 ${esc(nombreCorto[m] || m)} en ${esc(nombreCorto[datos.moneda] || datos.moneda)}</h3>
      ${filas}
      <div class="ajuste">
        <input class="cambio-mes" data-moneda="${m}" type="month" value="${C.claveMes(C.hoyISO())}" aria-label="Desde el mes">
        <input class="cambio-valor" data-moneda="${m}" type="text" inputmode="decimal" placeholder="cuánto vale" aria-label="Cuánto vale">
        <button type="button" class="boton" data-accion="poner-cambio" data-moneda="${m}">Poner</button>
      </div>`;
      }).join('')}
    </div>
    <div class="tarjeta">
      <h2>Año</h2>
      <p class="explica">El historial suma los meses por años que empiezan en este mes (con septiembre, de septiembre a agosto).</p>
      <div class="ajuste">
        <label for="inicio-anio">El año empieza en</label>
        <select id="inicio-anio">${opcionesMes}</select>
      </div>
    </div>
    <div class="tarjeta">
      <h2>Ingreso esperado al mes</h2>
      <p class="explica">Lo que cuentas con recibir cada mes (el sueldo, una renta…). Pones lo habitual y, si algún mes es distinto, esa cantidad en ese mes. En el Resumen y en el Historial lo verás junto a lo que de verdad entró.</p>
      ${listaEsperados}
      <button type="button" class="boton-linea" data-accion="nuevo-esperado">+ Añadir ingreso esperado</button>
    </div>
    ${tarjetaSueltas}
    ${tarjetaArchivadas}
    <div class="tarjeta">
      <h2>Categorías y presupuestos</h2>
      <p class="explica">Toca una para cambiar su nombre, su icono, dentro de cuál va o ponerle un presupuesto al mes (el de siempre y, si algún mes es distinto, el de ese mes). Toca el › de la izquierda para ver u ocultar sus subcategorías.</p>
      ${hayArbol ? `<button type="button" class="boton-linea" data-accion="plegar-todas">${catAbiertas.size ? 'Ver solo las categorías' : 'Ver también las subcategorías'}</button>` : ''}
      <h3 class="grupo-titulo">Gastos</h3>
      ${grupo('gasto')}
      <h3 class="grupo-titulo">Ingresos</h3>
      ${grupo('ingreso')}
      <button type="button" class="boton-linea" data-accion="nueva-cat">+ Añadir categoría</button>
    </div>
    <div class="tarjeta">
      <h2>Mover movimientos por texto</h2>
      <p class="explica">Para pasar de golpe a una categoría todos los movimientos cuya nota dice algo (una palabra, un nombre, «clase de…»). Escribes qué buscar, eliges la categoría y antes de mover nada ves cuáles son.</p>
      <button type="button" class="boton" data-accion="mover-texto">Mover movimientos por texto</button>
    </div>
    <div class="tarjeta">
      <h2>Organizar con una lista</h2>
      <p class="explica">Si ya tienes tus categorías escritas (por ejemplo, en un mensaje), pégalas y la app las crea y las ordena. Las que ya tienes con el mismo nombre se reutilizan con sus movimientos. Si una que ya tienes se llama distinto, ponla entre paréntesis detrás de la de tu lista y se junta en ella con sus movimientos, por ejemplo: -Golosinas (Caprichos). Antes de cambiar nada te enseño cómo queda. Ningún movimiento se borra.</p>
      <button type="button" class="boton" data-accion="organizar">Organizar con una lista</button>
    </div>
    <div class="tarjeta">
      <h2>Cuentas</h2>
      <p class="explica">Dónde está el dinero: efectivo, tarjeta de débito, tarjeta de crédito… Toca una para cambiarla.</p>
      ${listaCuentas}
      <button type="button" class="boton-linea" data-accion="nueva-cuenta">+ Añadir cuenta</button>
    </div>
    ${tarjetaSincro()}
    <div class="tarjeta">
      <h2>Copia de seguridad</h2>
      <p class="explica">Tus datos solo están en este móvil. Guarda una copia de vez en cuando (por ejemplo, mándatela por correo) para no perderlos si cambias de teléfono. La copia lleva también tus deudas, el calendario y la lista de compra.</p>
      <div class="botones-col">
        <button type="button" class="boton" data-accion="exportar">Guardar una copia</button>
        <button type="button" class="boton" data-accion="importar">Recuperar desde una copia</button>
      </div>
    </div>
    <div class="tarjeta">
      <h2>Traer datos de Wallet</h2>
      <p class="explica">Si apuntabas en la app Wallet, exporta tus movimientos a un archivo (CSV) y elígelo aquí. Antes de traer nada te enseño un resumen. Las transferencias entre tus cuentas no se traen.</p>
      <button type="button" class="boton" data-accion="wallet">Traer datos de Wallet</button>
    </div>
    <div class="tarjeta">
      <h2>Empezar de cero</h2>
      <p class="explica">Borra todos los movimientos y deja las categorías como al principio. El calendario y la lista de compra no se tocan.</p>
      <button type="button" class="boton peligro-suave" data-accion="borrar-todo">Borrar todo</button>
    </div>
    <p class="version">Versión ${esc(BUILD)}</p>`;

  $('#moneda').addEventListener('change', (e) => {
    datos.moneda = e.target.value;
    guardar();
    aviso(`Totales en ${nombreCorto[datos.moneda] || datos.moneda}`);
    pintar();
  });
  const guardarCambios = (nuevo, msg) => {
    datos.cambiosFijos = nuevo;
    C.ponerCambiosFijos(nuevo);
    guardar();
    aviso(msg);
    pintar();
  };
  document.querySelectorAll('[data-accion="poner-cambio"]').forEach((b) => b.addEventListener('click', () => {
    const m = b.dataset.moneda;
    const mes = document.querySelector(`.cambio-mes[data-moneda="${m}"]`).value;
    const v = parseFloat(document.querySelector(`.cambio-valor[data-moneda="${m}"]`).value.trim().replace(',', '.'));
    if (!/^\d{4}-\d{2}$/.test(mes) || !(v > 0) || !Number.isFinite(v)) { aviso('Pon el mes y cuánto vale'); return; }
    const clave = `${m}>${datos.moneda}`;
    const nuevo = { ...(datos.cambiosFijos || {}) };
    nuevo[clave] = { ...(nuevo[clave] || {}), [mes]: v };
    guardarCambios(nuevo, 'Cambio guardado');
  }));
  document.querySelectorAll('[data-accion="quitar-cambio"]').forEach((b) => b.addEventListener('click', () => {
    const clave = `${b.dataset.moneda}>${datos.moneda}`;
    const nuevo = { ...(datos.cambiosFijos || {}) };
    const porMes = { ...(nuevo[clave] || {}) };
    delete porMes[b.dataset.mes];
    if (Object.keys(porMes).length) nuevo[clave] = porMes; else delete nuevo[clave];
    guardarCambios(nuevo, 'Cambio quitado');
  }));
  $('#inicio-anio').addEventListener('change', (e) => {
    datos.inicioAño = Number(e.target.value);
    guardar();
    año = añoDeHoy();
    aviso(`Ahora el año va de ${C.nombreAño(año)}`);
    pintar();
  });
}

// ---------- Apuntar / editar movimiento ----------

function tipoMov() {
  return document.querySelector('#form-mov input[name="tipo"]:checked').value;
}

let catElegida = null; // categoría elegida al apuntar (en cualquier nivel)
let catElegida2 = null; // categoría de la segunda parte, si el gasto se divide en dos

/**
 * Botones de categoría: primero las principales del tipo; al elegir una que tiene subcategorías, aparecen debajo
 * (y luego las del tercer nivel). Se guarda la más concreta que esté marcada.
 */
function pintarChips(seleccion, parte = 1) {
  const tipo = tipoMov();
  const ruta = C.rutaCategoria(datos.categorias, seleccion);
  const elegida = ruta.length && ruta[0].tipo === tipo ? seleccion : null;
  if (parte === 1) catElegida = elegida; else catElegida2 = elegida;
  if (!elegida) ruta.length = 0;
  const chip = (c, marcada) => `
    <button type="button" class="chip" role="radio" aria-checked="${marcada}" data-cat="${esc(c.id)}">
      ${c.emoji ? `<span aria-hidden="true">${esc(c.emoji)}</span>` : ''}${esc(c.nombre)}
    </button>`;
  let html = '';
  let padre = null;
  for (let nivel = 0; nivel < C.NIVELES_MAX; nivel++) {
    // Las archivadas no se ofrecen para apuntar, salvo la que ya tiene el movimiento que se está editando.
    const opciones = C.hijasDe(datos.categorias, padre).filter((c) => c.tipo === tipo && (!c.archivada || c.id === ruta[nivel]?.id));
    if (!opciones.length) break;
    const arriba = ruta[nivel - 1];
    html += `<div class="chips${nivel ? ' sub' : ''}" role="radiogroup" aria-label="${esc(nivel ? `Dentro de ${arriba.nombre}` : 'Categoría')}">
      ${nivel ? `<span class="chips-etq">Dentro de ${esc(arriba.nombre)} (si quieres):</span>` : ''}
      ${opciones.map((c) => chip(c, c.id === ruta[nivel]?.id)).join('')}
    </div>`;
    if (!ruta[nivel]) break;
    padre = ruta[nivel].id;
  }
  if (ruta.length > 1) html += `<p class="se-guarda">Se guarda en: ${esc(ruta.map((c) => c.nombre).join(' › '))}</p>`;
  html += `<button type="button" class="boton" data-accion="nueva-cat-mov" data-parte="${parte}">+ Nueva categoría</button>`;
  $(parte === 1 ? '#mov-categorias' : '#mov-categorias2').innerHTML = html;
}

/** Categoría con la que se abre el formulario: la última usada de ese tipo o la primera principal. */
function categoriaPorDefecto(tipo) {
  return datos.categorias.find((c) => c.tipo === tipo && !c.archivada && c.id === ultimaCategoria[tipo])
    || datos.categorias.find((c) => c.tipo === tipo && !c.padre && !c.archivada);
}

function pintarCuentas(seleccion) {
  $('#mov-cuenta-bloque').hidden = !datos.cuentas.length;
  $('#mov-cuentas').innerHTML = datos.cuentas.map((c) => `
    <button type="button" class="chip" role="radio" aria-checked="${c.id === seleccion}" data-cuenta="${esc(c.id)}">
      <span aria-hidden="true">${esc(emojiCuenta(c))}</span>${esc(c.nombre)}
    </button>`).join('');
  pistaCuenta();
}

/** Debajo de las cuentas del movimiento: cómo dejarlo sin cuenta, o que va sin cuenta (v0.29). */
function pistaCuenta() {
  $('#mov-cuenta-pista').textContent = cuentaSeleccionada()
    ? 'Toca otra vez la cuenta para dejarlo sin cuenta.'
    : 'Va sin cuenta. Toca una para ponérsela.';
}

function cuentaSeleccionada() {
  const b = document.querySelector('#mov-cuentas [aria-checked="true"]');
  return b ? b.dataset.cuenta : null;
}

function catSeleccionada() {
  return catElegida;
}

function abrirMovimiento(id = null, tipoInicial = 'gasto', fechaInicial = null) {
  editandoMov = id;
  const m = id ? datos.movimientos.find((x) => x.id === id) : null;
  $('#dlg-mov-titulo').textContent = m ? 'Editar movimiento' : 'Nuevo movimiento';
  $('#mov-borrar').hidden = !m;
  $('#mov-a-transferencia').hidden = !!m; // un gasto o ingreso ya apuntado no se convierte en transferencia
  $('#mov-a-transferencia').parentElement.classList.toggle('tres', !m);
  $('#mov-error').hidden = true;
  const moneda = m ? (m.moneda || datos.moneda) : (ultimaMoneda || datos.moneda);
  $('#mov-moneda').innerHTML = Object.keys(C.MONEDAS)
    .map((cod) => `<label><input type="radio" name="moneda" value="${cod}" ${cod === moneda ? 'checked' : ''}><span>${cod}</span></label>`).join('');
  monedaBasePedida = m ? (m.importeBase && m.monedaBase ? m.monedaBase : '') : undefined;
  $('#mov-base-moneda').innerHTML = '';
  baseTocada = !!(m && m.importeBase && m.monedaBase);
  $('#mov-importe-base').value = baseTocada ? C.importeEditable(m.importeBase) : '';
  const tipo = m ? m.tipo : tipoInicial;
  document.querySelector(`#form-mov input[name="tipo"][value="${tipo}"]`).checked = true;
  $('#mov-importe').value = m ? C.importeEditable(m.importe) : '';
  $('#mov-nota').value = m ? m.nota : '';
  $('#mov-etiquetas').value = m ? (m.etiquetas || []).join(', ') : '';
  { // notas ya escritas, sin repetir y las más recientes primero, para completar al escribir
    const vistas = new Set();
    const notas = [...datos.movimientos].sort((x, y) => (y.fecha || '').localeCompare(x.fecha || '') || ((y.creado || 0) - (x.creado || 0)))
      .map((m) => (m.nota || '').trim()).filter((n) => { const k = n.toLowerCase(); if (!n || vistas.has(k)) return false; vistas.add(k); return true; }).slice(0, 300);
    $('#lista-notas').innerHTML = notas.map((n) => `<option value="${esc(n)}">`).join('');
  }
  $('#lista-etiquetas').innerHTML = C.todasLasEtiquetas(datos.movimientos).map((e) => `<option value="${esc(e)}">`).join('');
  pintarParecidos();
  // Si se está viendo otro mes, la fecha por defecto cae en ese mes (día 1), no en hoy.
  const hoy = C.hoyISO();
  $('#mov-fecha').value = m ? m.fecha : (fechaInicial || (C.claveMes(hoy) === mes ? hoy : `${mes}-01`));
  pintarChips(m ? m.categoria : categoriaPorDefecto(tipo)?.id);
  mostrarDivision(false);
  const cuentaDef = datos.cuentas.find((c) => c.id === ultimaCuenta) || datos.cuentas[0];
  pintarCuentas(m ? m.cuenta : cuentaDef?.id);
  actualizarBase();
  $('#dlg-mov').showModal();
  if (!m) setTimeout(() => $('#mov-importe').focus(), 50);
}

/**
 * Mientras se escribe la nota o las etiquetas de un movimiento, enseña debajo los ya apuntados que dicen lo mismo
 * (los más recientes primero), para ver si ya existe uno igual. La última etiqueta se compara como principio de
 * palabra: al escribir «vi» sale lo de «viaje».
 */
function pintarParecidos() {
  const caja = $('#mov-parecidos');
  const nota = $('#mov-nota').value.trim();
  const trozos = $('#mov-etiquetas').value.replace(/#/g, '').split(/[,;\n]/).map((x) => x.trim()).filter(Boolean);
  if (!nota && !trozos.length) { caja.hidden = true; caja.innerHTML = ''; return; }
  const norm = (x) => C.nombreComparable(x);
  const cuadra = (m) => {
    if (m.id === editandoMov) return false;
    if (nota && !C.textoDiceFrase(m.nota || '', nota)) return false;
    return trozos.every((t) => (m.etiquetas || []).some((e) => norm(e).startsWith(norm(t))));
  };
  const todos = datos.movimientos.filter(cuadra)
    .sort((a, b) => (b.fecha || '').localeCompare(a.fecha || '') || ((b.creado || 0) - (a.creado || 0)));
  if (!todos.length) {
    caja.innerHTML = '<p class="explica">Ninguno apuntado dice esto todavía.</p>';
    caja.hidden = false;
    return;
  }
  const filas = todos.slice(0, 6).map((m) => {
    const c = categoria(m.categoria);
    const moneda = m.moneda || datos.moneda;
    const signo = m.tipo === 'ingreso' ? '+' : '−';
    const ruta = c.id ? rutaDe(c.id) : c.nombre;
    const etq = (m.etiquetas || []).length ? ` · ${m.etiquetas.map((e) => `#${e}`).join(' ')}` : '';
    return `<li class="mov fila-parecida">
      <span class="emoji" aria-hidden="true">${esc(c.id ? emojiDe(c) : c.emoji)}</span>
      <span class="texto">
        <span class="titulo">${esc(m.nota || ruta)}</span>
        <span class="detalle">${esc(`${C.fechaDMA(m.fecha)} · ${ruta}${etq}`)}</span>
      </span>
      <span class="importe ${m.tipo}">${signo}${esc(C.formatoMoneda(m.importe, moneda))}</span>
    </li>`;
  }).join('');
  const mas = todos.length > 6 ? `<p class="explica">y ${todos.length - 6} más (míralos en Movimientos con el buscador)</p>` : '';
  caja.innerHTML = `<p class="etiqueta-moneda">Ya apuntados con esto (${todos.length})</p><ul class="lista">${filas}</ul>${mas}`;
  caja.hidden = false;
}

/** "Dividir en dos categorías": una segunda parte con su importe y su categoría; al guardar salen dos movimientos. */
function mostrarDivision(si) {
  $('#mov-division').hidden = !si;
  $('#mov-dividir').hidden = si;
  $('#mov-importe2').value = '';
  catElegida2 = null;
  $('#mov-categorias2').innerHTML = '';
  if (si) pintarChips(null, 2);
  actualizarDivision();
}

function actualizarDivision() {
  const nota = $('#mov-division-resto');
  const total = C.parseImporte($('#mov-importe').value);
  const parte2 = C.parseImporte($('#mov-importe2').value);
  nota.textContent = total != null && parte2 != null && parte2 < total
    ? `La primera categoría se queda con ${C.importeEditable(Math.round((total - parte2) * 100) / 100)}.` : '';
}

// Si el movimiento va en otra moneda, pide lo que costó en la principal y lo propone con el último tipo de cambio.
const monedaMov = () => document.querySelector('#mov-moneda input:checked')?.value || datos.moneda;

/** La moneda en que se cobró (la de la tarjeta), o '' si no hay equivalente que apuntar. */
const monedaCobro = () => $('#mov-base-moneda').value || '';

function actualizarBase() {
  $('#mov-codigo-moneda').textContent = monedaMov();
  const moneda = monedaMov();
  // Se puede apuntar lo que costó en cualquier moneda distinta a la del ticket, no solo en la principal.
  const opciones = Object.keys(C.MONEDAS).filter((c) => c !== moneda);
  const sel = $('#mov-base-moneda');
  const porDefecto = () => ''; // Juan (17/12/2026): siempre empieza en «Ninguna»
  let elegida;
  if (monedaBasePedida !== undefined) elegida = monedaBasePedida; // al editar: la que ya tenía
  else if (sel.options.length && (sel.value === '' || opciones.includes(sel.value))) elegida = sel.value; // se conserva la elección
  else elegida = porDefecto();
  monedaBasePedida = undefined;
  if (elegida && !opciones.includes(elegida)) elegida = porDefecto();
  sel.innerHTML = '<option value="">Ninguna (pagué directo en esa moneda)</option>'
    + opciones.map((c) => `<option value="${c}" ${c === elegida ? 'selected' : ''}>${esc(nombreCorto[c] || c)}</option>`).join('');
  const cobro = sel.value;
  $('#mov-base-campos').hidden = !cobro;
  if (!cobro) { $('#mov-tasa').textContent = ''; return; }
  $('#mov-base-etiqueta').textContent = `${tipoMov() === 'ingreso' ? 'Lo que recibiste' : 'Lo que te costó'} en ${nombreCorto[cobro] || cobro} (opcional)`;
  const importe = C.parseImporte($('#mov-importe').value);
  const fecha = C.esFechaISO($('#mov-fecha').value) ? $('#mov-fecha').value : C.hoyISO();
  const otros = datos.movimientos.filter((x) => x.id !== editandoMov);
  const t = C.tasa(C.tasasImplicitas(otros), moneda, cobro, C.claveMes(fecha));
  // Opcional: lo propuesto solo se ve de sombra; se guarda únicamente lo que la persona escribe.
  $('#mov-importe-base').placeholder = importe != null && t != null ? C.importeEditable(Math.round(importe * t)) : '0';
  const base = C.parseImporte($('#mov-importe-base').value);
  const nota = $('#mov-tasa');
  if (importe != null && base != null) nota.textContent = `Tipo de cambio: ${C.textoTipoDeCambio(moneda, cobro, base / importe)}`;
  else if (t == null) nota.textContent = 'Si fue una compra con dos monedas, escribe cuánto te cobraron. Si no, déjalo vacío.';
  else nota.textContent = 'Déjalo vacío si no quieres apuntarlo. Se convierte solo en las estadísticas.';
}

function guardarMovimiento() {
  const importe = C.parseImporte($('#mov-importe').value);
  const fecha = $('#mov-fecha').value;
  const moneda = monedaMov();
  const err = $('#mov-error');
  if (importe == null) { err.textContent = 'Escribe un importe mayor que cero.'; err.hidden = false; $('#mov-importe').focus(); return; }
  if (!C.esFechaISO(fecha)) { err.textContent = 'Elige una fecha.'; err.hidden = false; return; }
  let importeBase = null;
  const cobro = monedaCobro();
  if (cobro && cobro !== moneda) {
    importeBase = C.parseImporte($('#mov-importe-base').value);
  }
  const tipo = tipoMov();
  const cat = catSeleccionada();
  const cta = cuentaSeleccionada();
  const dividir = !$('#mov-division').hidden;
  let importe2 = null;
  if (dividir) {
    importe2 = C.parseImporte($('#mov-importe2').value);
    if (importe2 == null || importe2 >= importe) { err.textContent = 'Escribe cuánto va en la segunda categoría (menos que el total).'; err.hidden = false; $('#mov-importe2').focus(); return; }
    if (!catElegida2) { err.textContent = 'Elige la segunda categoría.'; err.hidden = false; return; }
  }
  const campos = {
    tipo, importe, moneda, importeBase, monedaBase: importeBase ? cobro : null,
    categoria: cat, cuenta: cta, nota: $('#mov-nota').value.trim().slice(0, 200), fecha,
    etiquetas: C.parseEtiquetas($('#mov-etiquetas').value),
  };
  let segunda = null;
  if (dividir) {
    const r2 = (x) => Math.round(x * 100) / 100;
    const base2 = importeBase ? r2(importeBase * importe2 / importe) : null;
    segunda = { ...campos, importe: importe2, importeBase: base2, monedaBase: base2 ? cobro : null, categoria: catElegida2 };
    campos.importe = r2(importe - importe2);
    campos.importeBase = importeBase ? r2(importeBase - base2) : null;
  }
  let antesSinCuenta = null; // si se le pone cuenta a uno que estaba «Sin cuenta», para poder deshacerlo (v0.29)
  if (editandoMov) {
    const m = datos.movimientos.find((x) => x.id === editandoMov);
    if (m && cta && !datos.cuentas.some((c) => c.id === m.cuenta)) antesSinCuenta = [{ ...m }];
    if (m) Object.assign(m, campos);
  } else {
    datos.movimientos.push({ id: C.nuevoId(), creado: Date.now(), ...campos });
  }
  if (segunda) datos.movimientos.push({ id: C.nuevoId(), creado: Date.now(), ...segunda });
  if (cat) ultimaCategoria[tipo] = cat;
  ultimaMoneda = moneda;
  if (cta) ultimaCuenta = cta;
  if (!guardar()) return;
  $('#dlg-mov').close();
  mes = C.claveMes(fecha);
  año = C.inicioDelAño(mes, datos.inicioAño);
  const texto = segunda ? 'Gasto dividido en dos' : editandoMov ? 'Cambios guardados' : `${tipo === 'ingreso' ? 'Ingreso' : 'Gasto'} apuntado`;
  if (antesSinCuenta) apuntarAsignacion(antesSinCuenta, [], cta, `${texto}: ahora es de «${cuenta(cta).nombre}»`);
  else aviso(texto);
  pintar();
}

async function borrarMovimiento() {
  const id = editandoMov;
  $('#dlg-mov').close();
  const ok = await confirmar({ titulo: '¿Borrar este movimiento?', texto: 'No se puede deshacer.', si: 'Borrar' });
  if (!ok) { abrirMovimiento(id); return; }
  datos.movimientos = datos.movimientos.filter((m) => m.id !== id);
  guardar();
  aviso('Movimiento borrado');
  pintar();
}

// ---------- Transferencias entre cuentas ----------
// Se apuntan desde el mismo "+" (pestaña "Entre cuentas"). Cuánto sale va en la moneda de la cuenta de salida y
// cuánto llega en la de la de entrada; si las dos tienen la misma moneda, lo que llega se copia de lo que sale.

const monedaCuenta = (id) => datos.cuentas.find((c) => c.id === id)?.moneda || datos.moneda;
const cuentaMarcada = (sel) => document.querySelector(`${sel} [aria-checked="true"]`)?.dataset.cuenta || null;

function pintarCuentasTrans(sel, seleccion) {
  $(sel).innerHTML = datos.cuentas.map((c) => `
    <button type="button" class="chip" role="radio" aria-checked="${c.id === seleccion}" data-cuenta="${esc(c.id)}">
      <span aria-hidden="true">${esc(emojiCuenta(c))}</span>${esc(c.nombre)}${(c.moneda || datos.moneda) !== datos.moneda ? ` (${esc(c.moneda)})` : ''}
    </button>`).join('');
}

function abrirTransferencia(id = null, fechaInicial = null) {
  editandoTrans = id;
  const t = id ? datos.transferencias.find((x) => x.id === id) : null;
  $('#dlg-trans-titulo').textContent = t ? 'Editar paso entre cuentas' : 'Pasar dinero entre cuentas';
  $('#trans-tipos').hidden = !!t;
  document.querySelector('#form-trans input[name="trans-tipo"][value="transferencia"]').checked = true;
  $('#trans-borrar').hidden = !t;
  $('#trans-error').hidden = true;
  const pocas = datos.cuentas.length < 2 && !t;
  $('#trans-pocas').hidden = !pocas;
  $('#trans-campos').hidden = pocas;
  $('#trans-guardar').hidden = pocas;
  const desde = t ? t.desde : (datos.cuentas.find((c) => c.id === ultimaCuenta) || datos.cuentas[0])?.id;
  const hacia = t ? t.hacia : datos.cuentas.find((c) => c.id !== desde)?.id;
  pintarCuentasTrans('#trans-desde', desde);
  pintarCuentasTrans('#trans-hacia', hacia);
  $('#trans-sale').value = t ? C.importeEditable(t.sale) : '';
  $('#trans-llega').value = t ? C.importeEditable(t.llega) : '';
  llegaTocado = !!t && !(t.monedaSale === t.monedaLlega && t.sale === t.llega);
  $('#trans-nota').value = t ? t.nota : '';
  const hoy = C.hoyISO();
  $('#trans-fecha').value = t ? t.fecha : (fechaInicial || (C.claveMes(hoy) === mes ? hoy : `${mes}-01`));
  actualizarTrans();
  $('#dlg-trans').showModal();
  if (!t && !pocas) setTimeout(() => $('#trans-sale').focus(), 50);
}

/** Etiquetas con la moneda de cada lado, lo que llega propuesto y el tipo de cambio que sale de lo escrito. */
function actualizarTrans() {
  const mSale = monedaCuenta(cuentaMarcada('#trans-desde'));
  const mLlega = monedaCuenta(cuentaMarcada('#trans-hacia'));
  const nombre = (m) => nombreCorto[m] || m;
  $('#trans-sale-etiqueta').textContent = `Cuánto sale (en ${nombre(mSale)})`;
  $('#trans-llega-etiqueta').textContent = `Cuánto llega (en ${nombre(mLlega)})`;
  const sale = C.parseImporte($('#trans-sale').value);
  const nota = $('#trans-tasa');
  if (mSale === mLlega) {
    if (!llegaTocado) $('#trans-llega').value = $('#trans-sale').value;
    $('#trans-llega').placeholder = '0';
    nota.textContent = 'Si llegó menos (por una comisión), cámbialo.';
    return;
  }
  if (!llegaTocado) $('#trans-llega').value = '';
  // Lo propuesto, de sombra: el tipo de cambio de lo ya apuntado (movimientos y otras transferencias).
  const fecha = C.esFechaISO($('#trans-fecha').value) ? $('#trans-fecha').value : C.hoyISO();
  const comoMovs = datos.transferencias.filter((x) => x.id !== editandoTrans)
    .map((x) => ({ moneda: x.monedaSale, importe: x.sale, monedaBase: x.monedaLlega, importeBase: x.llega, fecha: x.fecha }));
  const tasa = C.tasa(C.tasasImplicitas([...datos.movimientos, ...comoMovs]), mSale, mLlega, C.claveMes(fecha));
  $('#trans-llega').placeholder = sale != null && tasa != null ? C.importeEditable(Math.round(sale * tasa)) : '0';
  const llega = C.parseImporte($('#trans-llega').value);
  nota.textContent = sale != null && llega != null
    ? `Tipo de cambio: ${C.textoTipoDeCambio(mSale, mLlega, llega / sale)}`
    : 'Escribe lo que salió de una y lo que llegó a la otra: así cuadra el cambio.';
}

function guardarTransferencia() {
  const desde = cuentaMarcada('#trans-desde');
  const hacia = cuentaMarcada('#trans-hacia');
  const sale = C.parseImporte($('#trans-sale').value);
  const llega = C.parseImporte($('#trans-llega').value);
  const fecha = $('#trans-fecha').value;
  const err = $('#trans-error');
  const fallo = C.comprobarTransferencia({ desde, hacia, sale, llega, fecha });
  if (fallo) { err.textContent = fallo; err.hidden = false; return; }
  const campos = {
    fecha, desde, hacia, sale, monedaSale: monedaCuenta(desde), llega, monedaLlega: monedaCuenta(hacia),
    nota: $('#trans-nota').value.trim().slice(0, 200),
  };
  if (editandoTrans) {
    const t = datos.transferencias.find((x) => x.id === editandoTrans);
    if (t) Object.assign(t, campos);
  } else {
    datos.transferencias.push({ id: C.nuevoId(), creado: Date.now(), ...campos });
  }
  if (!guardar()) return;
  $('#dlg-trans').close();
  mes = C.claveMes(fecha);
  año = C.inicioDelAño(mes, datos.inicioAño);
  aviso(editandoTrans ? 'Cambios guardados' : 'Paso entre cuentas apuntado');
  pintar();
}

async function borrarTransferencia() {
  const id = editandoTrans;
  $('#dlg-trans').close();
  const ok = await confirmar({ titulo: '¿Borrar este paso entre cuentas?', texto: 'Los saldos de las dos cuentas vuelven a como estaban. No se puede deshacer.', si: 'Borrar' });
  if (!ok) { abrirTransferencia(id); return; }
  datos.transferencias = datos.transferencias.filter((t) => t.id !== id);
  guardar();
  aviso('Paso entre cuentas borrado');
  pintar();
}

// ---------- Categorías ----------

function tipoCat() {
  return document.querySelector('#form-cat input[name="cat-tipo"]:checked').value;
}

/** Opciones de "Dentro de": ninguna (principal) o las del mismo tipo donde cabe sin pasar de tres niveles. */
function pintarPadres(seleccion) {
  const opciones = C.padresPosibles(datos.categorias, editandoCat, tipoCat());
  $('#cat-padre').innerHTML = '<option value="">Ninguna (es una categoría principal)</option>'
    + opciones.map((f) => `<option value="${esc(f.categoria.id)}" ${f.categoria.id === seleccion ? 'selected' : ''}>${esc(C.textoRuta(datos.categorias, f.categoria.id))}</option>`).join('')
    + (editandoCat ? '' : '<option value="__nueva">+ Crear una categoría nueva para meterla dentro…</option>');
}

let borradorHija = null; // la categoría a medias mientras se crea la de arriba donde irá dentro: { nombre, emoji, tipo, presupuesto, presMes }
let catDesdeMov = null; // si la categoría nueva se crea desde el formulario de un movimiento: { parte, idsAntes }

function abrirCategoria(id = null, tipoInicial = 'gasto', borrador = null, padreInicial = null) {
  editandoCat = id;
  const c = id ? datos.categorias.find((x) => x.id === id) : null;
  $('#dlg-cat-titulo').textContent = c ? 'Editar categoría' : 'Nueva categoría';
  $('#cat-emoji').value = c ? c.emoji : '🏷️';
  $('#cat-nombre').value = c ? c.nombre : '';
  document.querySelector(`#form-cat input[name="cat-tipo"][value="${c ? c.tipo : tipoInicial}"]`).checked = true;
  if (borrador) {
    $('#cat-emoji').value = borrador.emoji;
    $('#cat-nombre').value = borrador.nombre;
  }
  pintarPadres(c ? c.padre : padreInicial);
  $('#cat-presupuesto').value = c && c.presupuesto ? C.importeEditable(c.presupuesto) : (borrador?.presupuesto || '');
  $('#cat-presupuesto-campo').hidden = tipoCat() === 'ingreso';
  abrirRejilla('cat', c && c.tipo === 'gasto' ? c.presupuestoMes : null, borrador?.presMes || null);
  $('#cat-pres-meses').open = [...rejillas.cat.borrador.values()].some((t) => String(t).trim());
  $('#cat-borrar').hidden = !c;
  $('#cat-ver-movs').hidden = !c || !datos.movimientos.some((m) => m.categoria === c.id);
  $('#cat-archivar').hidden = !c;
  $('#cat-archivar').textContent = c && c.archivada ? 'Desarchivar' : 'Archivar';
  $('#cat-pasar').hidden = true;
  $('[data-accion="pasar-cat"]').hidden = !c || !datos.categorias.some((x) => x.tipo === c.tipo && x.id !== c.id);
  $('#cat-mover-aqui').hidden = !c || c.archivada;
  $('#cat-error').hidden = true;
  if (!$('#dlg-cat').open) $('#dlg-cat').showModal();
  if (!c) setTimeout(() => $('#cat-nombre').focus(), 50);
}

function guardarCategoria() {
  const nombre = $('#cat-nombre').value.trim().slice(0, 40);
  const err = $('#cat-error');
  if (!nombre) { err.textContent = 'Ponle un nombre.'; err.hidden = false; return; }
  const tipo = tipoCat();
  const txtPres = $('#cat-presupuesto').value.trim();
  let presupuesto = null;
  if (tipo === 'gasto' && txtPres) {
    presupuesto = C.parseImporte(txtPres);
    if (presupuesto == null) { err.textContent = 'El presupuesto tiene que ser un importe mayor que cero, o déjalo vacío.'; err.hidden = false; return; }
  }
  // Lo de cada mes (v0.40): vacío o igual a lo habitual no se guarda.
  let presupuestoMes = null;
  if (tipo === 'gasto') {
    const r = leerRejilla('cat');
    if (r.error) { err.textContent = r.error; err.hidden = false; $('#cat-pres-meses').open = true; return; }
    presupuestoMes = C.ponerPresupuestoMes(r.porMes, presupuesto);
  }
  // "Dentro de" solo ofrece sitios válidos; se comprueba igual por si acaso (sin ciclos ni más de tres niveles).
  const elegido = $('#cat-padre').value || null;
  const padre = elegido && C.padresPosibles(datos.categorias, editandoCat, tipo).some((f) => f.categoria.id === elegido) ? elegido : null;
  const campos = { emoji: $('#cat-emoji').value.trim().slice(0, 8), nombre, tipo, presupuesto, padre, presupuestoMes };
  const sinMeses = (x) => { if (!x.presupuestoMes) delete x.presupuestoMes; return x; };
  const antes = JSON.stringify(datos.categorias);
  if (editandoCat) {
    const c = datos.categorias.find((x) => x.id === editandoCat);
    if (c) {
      // Si cambia de gasto a ingreso (o al revés), sus subcategorías cambian con ella.
      if (c.tipo !== tipo) {
        const suyas = C.descendientes(datos.categorias, c.id);
        for (const x of datos.categorias) {
          if (x.id !== c.id && suyas.has(x.id)) sinMeses(Object.assign(x, { tipo, presupuesto: tipo === 'ingreso' ? null : x.presupuesto, presupuestoMes: tipo === 'ingreso' ? null : x.presupuestoMes }));
        }
      }
      sinMeses(Object.assign(c, campos));
    }
  } else {
    datos.categorias.push(sinMeses({ id: C.nuevoId(), ...campos }));
  }
  datos.categorias = C.normalizarArbol(datos.categorias);
  // Guardarla (dentro de otra o como principal) es decidir su sitio: deja de estar "Sin colocar".
  const sinColocarAntes = datos.sinColocar;
  if (editandoCat) quitarDeSinColocar(editandoCat);
  if (!guardar()) { datos.categorias = JSON.parse(antes); datos.sinColocar = sinColocarAntes; return; }
  $('#dlg-cat').close();
  aviso('Categoría guardada');
  if (borradorHija) {
    // Era la de arriba: se vuelve a la que se estaba creando, ya dentro de ella.
    const b = borradorHija;
    borradorHija = null;
    const arriba = datos.categorias.findLast((x) => x.nombre === nombre && x.tipo === tipo);
    abrirCategoria(null, b.tipo, b, arriba ? arriba.id : null);
    pintar();
    return;
  }
  if (catDesdeMov) {
    // Creada desde el formulario de un movimiento: queda elegida ahí.
    const { parte, idsAntes } = catDesdeMov;
    catDesdeMov = null;
    const nueva = datos.categorias.findLast((x) => !idsAntes.has(x.id));
    if (nueva && $('#dlg-mov').open) pintarChips(nueva.id, parte);
  }
  pintar();
}

let listaDeCat = null; // categoría cuya lista de movimientos está abierta (para volver a ella tras editar uno)

/** Todos los movimientos de una categoría, más recientes primero, para cambiarles la categoría uno a uno. */
function verMovimientosDeCat(id) {
  listaDeCat = id;
  const c = datos.categorias.find((x) => x.id === id);
  const lista = datos.movimientos.filter((m) => m.categoria === id)
    .sort((x, y) => y.fecha.localeCompare(x.fecha) || ((y.creado || 0) - (x.creado || 0)));
  $('#dlg-movs-cat-titulo').textContent = c ? c.nombre : 'Movimientos';
  const html = lista.map((m) => {
    const signo = m.tipo === 'ingreso' ? '+' : '−';
    return `<li><button type="button" class="mov" data-accion="editar-mov-de-cat" data-id="${esc(m.id)}">
      <span class="texto">
        <span class="titulo">${esc(m.nota || (m.tipo === 'ingreso' ? 'Ingreso' : 'Gasto'))}</span>
        <span class="detalle">${esc(C.fechaDMA(m.fecha))}</span>
      </span>
      <span class="importe ${m.tipo}">${signo}${esc(C.formatoMoneda(m.importe, m.moneda || datos.moneda))}</span>
    </button></li>`;
  }).join('');
  $('#movs-cat-lista').innerHTML = lista.length ? `<ul class="lista">${html}</ul>` : '<p class="subtitulo">Ya no queda ninguno.</p>';
  if (!$('#dlg-movs-cat').open) $('#dlg-movs-cat').showModal();
}

/** Archivar saca la categoría (y sus subcategorías) de las que se ofrecen al apuntar; sus movimientos no se tocan. */
function archivarCategoria() {
  const c = datos.categorias.find((x) => x.id === editandoCat);
  if (!c) return;
  const antes = JSON.stringify(datos.categorias);
  const sinColocarAntes = datos.sinColocar;
  if (c.archivada) {
    // Al desarchivarla, también sus de arriba, para que no quede escondida dentro de una archivada.
    for (const a of C.rutaCategoria(datos.categorias, c.id)) delete a.archivada;
  } else {
    for (const x of datos.categorias) if (x.id === c.id || C.descendientes(datos.categorias, c.id).has(x.id)) x.archivada = true;
    quitarDeSinColocar(c.id);
  }
  if (!guardar()) { datos.categorias = JSON.parse(antes); datos.sinColocar = sinColocarAntes; return; }
  $('#dlg-cat').close();
  aviso(c.archivada ? 'Categoría archivada' : 'Categoría desarchivada');
  pintar();
}

async function borrarCategoria() {
  const id = editandoCat;
  const c = datos.categorias.find((x) => x.id === id);
  const usos = datos.movimientos.filter((m) => m.categoria === id).length;
  const hijas = C.hijasDe(datos.categorias, id);
  const arriba = c && c.padre ? datos.categorias.find((x) => x.id === c.padre) : null;
  $('#dlg-cat').close();
  let texto = usos
    ? `Tiene ${usos} movimiento${usos === 1 ? '' : 's'}. No se borran: pasarán a «Sin categoría».`
    : 'No tiene movimientos.';
  if (hijas.length) {
    texto += ` Sus ${hijas.length === 1 ? 'subcategoría' : `${hijas.length} subcategorías`} no se borra${hijas.length === 1 ? '' : 'n'}: `
      + (arriba ? `pasa${hijas.length === 1 ? '' : 'n'} a estar dentro de «${arriba.nombre}».` : `pasa${hijas.length === 1 ? '' : 'n'} a ser principal${hijas.length === 1 ? '' : 'es'}.`);
  }
  const ok = await confirmar({ titulo: `¿Borrar «${c ? c.nombre : ''}»?`, texto, si: 'Borrar' });
  if (!ok) { abrirCategoria(id); return; }
  datos.categorias = C.normalizarArbol(C.quitarCategoria(datos.categorias, id));
  olvidarCategoriasQuitadas();
  guardar();
  aviso('Categoría borrada');
  pintar();
}

/** "Pasar sus movimientos a otra…": enseña a cuál (las del mismo tipo, menos ella). */
function mostrarPasar() {
  const c = datos.categorias.find((x) => x.id === editandoCat);
  if (!c) return;
  const opciones = C.ordenArbol(datos.categorias, c.tipo).filter((f) => f.categoria.id !== c.id);
  $('#cat-destino').innerHTML = '<option value="">Elige una…</option>'
    + opciones.map((f) => `<option value="${esc(f.categoria.id)}">${esc(C.textoRuta(datos.categorias, f.categoria.id))}</option>`).join('');
  $('#cat-pasar').hidden = false;
  $('[data-accion="pasar-cat"]').hidden = true;
  $('#cat-destino').focus();
}

async function pasarCategoria() {
  const id = editandoCat;
  const c = datos.categorias.find((x) => x.id === id);
  const destino = $('#cat-destino').value;
  const err = $('#cat-error');
  if (!c) return;
  if (!destino) { err.textContent = 'Elige a qué categoría pasan sus movimientos.'; err.hidden = false; return; }
  const usos = datos.movimientos.filter((m) => m.categoria === id).length;
  const hijas = C.hijasDe(datos.categorias, id).length;
  $('#dlg-cat').close();
  const ok = await confirmar({
    titulo: `¿Pasar ${plural(usos, 'movimiento', 'movimientos')} a «${rutaDe(destino)}»?`,
    texto: `Después se borra «${c.nombre}».${hijas ? ` Sus subcategorías no se borran: suben un nivel.` : ''}`,
    si: 'Pasar y borrar',
    peligro: false,
  });
  if (!ok) { abrirCategoria(id); return; }
  const antes = { categorias: datos.categorias, movimientos: datos.movimientos, sinColocar: datos.sinColocar };
  const r = C.pasarMovimientos(datos.categorias, datos.movimientos, id, destino);
  datos.categorias = C.normalizarArbol(r.categorias);
  datos.movimientos = r.movimientos;
  olvidarCategoriasQuitadas();
  if (!guardar()) { Object.assign(datos, antes); return; }
  aviso(`${plural(r.n, 'movimiento pasado', 'movimientos pasados')} a «${rutaDe(destino)}»`);
  pintar();
}

/** Tras quitar categorías: que "la última usada" y "Sin colocar" no apunten a ninguna que ya no existe. */
function olvidarCategoriasQuitadas() {
  const ids = new Set(datos.categorias.map((c) => c.id));
  for (const t of ['gasto', 'ingreso']) if (!ids.has(ultimaCategoria[t])) ultimaCategoria[t] = null;
  datos.sinColocar = (datos.sinColocar || []).filter((id) => ids.has(id));
}

const quitarDeSinColocar = (id) => { datos.sinColocar = (datos.sinColocar || []).filter((x) => x !== id); };

// ---------- Mover movimientos por texto ----------

let desmarcados = new Set(); // en la vista previa, los que la persona ha quitado tocándolos
let planMover = null; // lo que se movería con lo escrito y la categoría elegida

/** Abre "Mover movimientos por texto"; desde una categoría, ya con ella elegida como destino. */
function abrirMover(destino = null) {
  desmarcados = new Set();
  const opcion = (f) => `<option value="${esc(f.categoria.id)}" ${f.categoria.id === destino ? 'selected' : ''}>${esc(C.textoRuta(datos.categorias, f.categoria.id))}</option>`;
  const grupo = (tipo, titulo) => {
    const filas = C.ordenArbol(datos.categorias, tipo).filter((f) => !f.categoria.archivada || f.categoria.id === destino);
    return filas.length ? `<optgroup label="${titulo}">${filas.map(opcion).join('')}</optgroup>` : '';
  };
  $('#mover-destino').innerHTML = `<option value="">Elige una…</option>${grupo('gasto', 'Gastos')}${grupo('ingreso', 'Ingresos')}`;
  $('#mover-texto').value = '';
  $('#mover-error').hidden = true;
  pintarMover();
  $('#dlg-mover').showModal();
  setTimeout(() => $('#mover-texto').focus(), 50);
}

/** Vista previa: cuántos y cuáles se moverían, cada uno con su casilla para quitarlo. */
function pintarMover() {
  const frases = C.frasesDeBusqueda($('#mover-texto').value);
  const destino = $('#mover-destino').value || null;
  const res = $('#mover-resultado');
  const boton = $('#mover-ok');
  planMover = null;
  boton.disabled = true;
  boton.textContent = 'Mover';
  if (!frases.length) { res.innerHTML = ''; return; }
  const p = C.planMoverPorTexto(datos.movimientos, datos.categorias, frases, destino);
  const total = p.aMover.length + p.yaEstan.length + p.otroTipo.length;
  if (!total) {
    res.innerHTML = `<p class="explica">Ningún movimiento dice ${frases.map((f) => `«${esc(f)}»`).join(' ni ')} en la nota. Si lo que buscas es una categoría con ese nombre, ábrela en Ajustes y usa «Pasar sus movimientos a otra…».</p>`;
    return;
  }
  const notas = [];
  if (p.yaEstan.length) notas.push(`${plural(p.yaEstan.length, 'ya está', 'ya están')} en esa categoría.`);
  if (p.otroTipo.length) {
    const tipoDestino = categoria(destino).tipo;
    notas.push(`${p.otroTipo.length === 1 ? 'Hay 1 de' : `Hay ${p.otroTipo.length} de`} ${tipoDestino === 'gasto' ? 'ingreso' : 'gasto'} que no se ${p.otroTipo.length === 1 ? 'mueve' : 'mueven'}: la categoría es de ${tipoDestino === 'gasto' ? 'gastos' : 'ingresos'}.`);
  }
  const fila = ({ movimiento: m }) => {
    const c = categoria(m.categoria);
    const signo = m.tipo === 'ingreso' ? '+' : '−';
    return `<li><label class="mov">
      <input type="checkbox" data-id="${esc(m.id)}" ${desmarcados.has(m.id) ? '' : 'checked'}>
      <span class="texto">
        <span class="titulo">${esc(m.nota)}</span>
        <span class="detalle">${esc(C.fechaDMA(m.fecha))} · ahora en ${esc(c.id ? rutaDe(c.id) : c.nombre)}</span>
      </span>
      <span class="importe ${m.tipo}">${signo}${esc(C.formatoMoneda(m.importe, m.moneda || datos.moneda))}</span>
    </label></li>`;
  };
  if (!destino) {
    res.innerHTML = `<p class="explica"><strong>${plural(total, 'movimiento dice', 'movimientos dicen')} eso.</strong> Elige arriba a qué categoría van.</p>`;
    return;
  }
  planMover = { destino, ids: p.aMover.map((e) => e.movimiento.id) };
  res.innerHTML = `
    <p class="explica"><strong>${p.aMover.length ? `${plural(p.aMover.length, 'movimiento dice', 'movimientos dicen')} eso.` : 'No hay ninguno que mover.'}</strong>
      ${p.aMover.length ? 'Revísalos: si alguno no va, tócalo para quitarle la marca.' : ''} ${notas.map(esc).join(' ')}</p>
    ${p.aMover.length ? `<ul class="lista mover-lista">${p.aMover.map(fila).join('')}</ul>` : ''}`;
  contarMarcados();
}

/** El botón dice cuántos se moverán (los marcados). */
function contarMarcados() {
  const boton = $('#mover-ok');
  const n = planMover ? planMover.ids.filter((id) => !desmarcados.has(id)).length : 0;
  boton.disabled = !n;
  boton.textContent = n ? `Mover ${plural(n, 'movimiento', 'movimientos')}` : 'Mover';
}

function moverPorTexto() {
  const ids = planMover ? planMover.ids.filter((id) => !desmarcados.has(id)) : [];
  if (!ids.length) return;
  const { destino } = planMover;
  const antes = datos.movimientos;
  const r = C.moverMovimientos(datos.movimientos, ids, destino);
  datos.movimientos = r.movimientos;
  if (!guardar()) { datos.movimientos = antes; return; }
  planMover = null;
  $('#dlg-mover').close();
  aviso(`${plural(r.n, 'movimiento movido', 'movimientos movidos')} a «${rutaDe(destino)}»`);
  pintar();
}

// ---------- Seleccionar varios movimientos ----------

let selIds = []; // los movimientos que se ofrecen en la hoja, en orden
let selMarcados = new Set();
let selVuelta = null; // categoría cuya lista se reabre al acabar (null: venía de Movimientos)

/** Abre la hoja con los movimientos del mes (origen null) o de una categoría. */
function abrirSeleccion(origen = null) {
  selVuelta = origen;
  const lista = (origen ? datos.movimientos.filter((m) => m.categoria === origen) : C.movimientosDelMes(datos.movimientos, mes))
    .slice().sort((x, y) => y.fecha.localeCompare(x.fecha) || ((y.creado || 0) - (x.creado || 0)));
  selIds = lista.map((m) => m.id);
  selMarcados = new Set();
  const fila = (m) => {
    const c = categoria(m.categoria);
    const signo = m.tipo === 'ingreso' ? '+' : '−';
    return `<li><label class="mov">
      <input type="checkbox" data-id="${esc(m.id)}">
      <span class="texto">
        <span class="titulo">${esc(m.nota || (m.tipo === 'ingreso' ? 'Ingreso' : 'Gasto'))}</span>
        <span class="detalle">${esc(C.fechaDMA(m.fecha))} · ${esc(c.id ? rutaDe(c.id) : c.nombre)}</span>
      </span>
      <span class="importe ${m.tipo}">${signo}${esc(C.formatoMoneda(m.importe, m.moneda || datos.moneda))}</span>
    </label></li>`;
  };
  $('#sel-lista').innerHTML = lista.length ? `<ul class="lista mover-lista sel-lista">${lista.map(fila).join('')}</ul>` : '<p class="subtitulo">No hay movimientos.</p>';
  const opcion = (f) => `<option value="${esc(f.categoria.id)}">${esc(C.textoRuta(datos.categorias, f.categoria.id))}</option>`;
  const grupo = (tipo, titulo) => {
    const filas = C.ordenArbol(datos.categorias, tipo).filter((f) => !f.categoria.archivada);
    return filas.length ? `<optgroup label="${titulo}">${filas.map(opcion).join('')}</optgroup>` : '';
  };
  $('#sel-destino').innerHTML = `<option value="">Elige una…</option>${grupo('gasto', 'Gastos')}${grupo('ingreso', 'Ingresos')}`;
  $('#sel-error').hidden = true;
  contarSeleccion();
  if (!$('#dlg-sel').open) $('#dlg-sel').showModal();
}

function contarSeleccion() {
  const n = selMarcados.size;
  const boton = $('#sel-ok');
  boton.disabled = !n || !$('#sel-destino').value;
  boton.textContent = n ? `Mover ${plural(n, 'movimiento', 'movimientos')}` : 'Mover';
  $('#sel-todos').textContent = n && n === selIds.length ? 'Quitar todas las marcas' : 'Marcar todos';
  $('#sel-todos').hidden = !selIds.length;
}

function moverSeleccion() {
  const destino = $('#sel-destino').value;
  if (!destino || !selMarcados.size) return;
  const tipoDestino = categoria(destino).tipo;
  const ids = datos.movimientos.filter((m) => selMarcados.has(m.id) && m.tipo === tipoDestino).map((m) => m.id);
  const otroTipo = selMarcados.size - ids.length;
  if (!ids.length) {
    $('#sel-error').textContent = `Esa categoría es de ${tipoDestino === 'gasto' ? 'gastos' : 'ingresos'} y lo que marcaste es de ${tipoDestino === 'gasto' ? 'ingresos' : 'gastos'}. Elige otra.`;
    $('#sel-error').hidden = false;
    return;
  }
  const antes = datos.movimientos;
  const r = C.moverMovimientos(datos.movimientos, ids, destino);
  datos.movimientos = r.movimientos;
  if (!guardar()) { datos.movimientos = antes; return; }
  $('#dlg-sel').close();
  aviso(`${plural(r.n, 'movimiento movido', 'movimientos movidos')} a «${rutaDe(destino)}»${otroTipo ? `. ${plural(otroTipo, 'se quedó', 'se quedaron')} donde estaba${otroTipo === 1 ? '' : 'n'}: era${otroTipo === 1 ? '' : 'n'} de otro tipo` : ''}`);
  if (selVuelta) verMovimientosDeCat(selVuelta);
  pintar();
}

// ---------- Organizar con una lista ----------

let planLista = null; // lo que se va a hacer, calculado en "Ver cómo queda"

function abrirLista() {
  planLista = null;
  $('#lista-paso1').hidden = false;
  $('#lista-paso2').hidden = true;
  $('#lista-error').hidden = true;
  $('#dlg-lista').showModal();
  setTimeout(() => $('#lista-texto').focus(), 50);
}

function verLista() {
  const { nodos, ignoradas } = C.leerListaCategorias($('#lista-texto').value);
  const err = $('#lista-error');
  if (!nodos.length) {
    err.textContent = 'No encuentro ningún nombre en la lista. Escribe una categoría por línea.';
    err.hidden = false;
    return;
  }
  err.hidden = true;
  const p = C.planOrganizar(nodos, datos.categorias, datos.movimientos);
  planLista = p;
  const usos = new Map();
  for (const m of datos.movimientos) usos.set(m.categoria, (usos.get(m.categoria) || 0) + 1);
  const cambios = [];
  if (p.nuevas) cambios.push(`${plural(p.nuevas, 'categoría nueva', 'categorías nuevas')}.`);
  if (p.movidas) cambios.push(`${p.movidas} que ya tenías ${p.movidas === 1 ? 'se coloca' : 'se colocan'} en su sitio, con sus movimientos.`);
  if (p.iguales) cambios.push(`${p.iguales} que ya tenías ${p.iguales === 1 ? 'ya estaba' : 'ya estaban'} bien.`);
  if (p.fusiones.length) {
    const destino = (id) => p.filas.find((f) => f.id === id)?.nombre || '';
    cambios.push(`${p.fusiones.length} que ya tenías ${p.fusiones.length === 1 ? 'se junta' : 'se juntan'} en otra (por los nombres entre paréntesis): ${plural(p.movimientosCambiados, 'movimiento cambia', 'movimientos cambian')} de categoría.
      <details><summary>Ver cuáles</summary>${p.fusiones.map((f) => `${esc(f.nombre)} → ${esc(destino(f.destino))} (${plural(f.n, 'movimiento', 'movimientos')})`).join('<br>')}</details>`);
  }
  if (p.sinTocar.length) {
    const conMovs = p.sinTocar.filter((c) => usos.get(c.id)).length;
    cambios.push(`${p.sinTocar.length} que ya tenías no ${p.sinTocar.length === 1 ? 'está' : 'están'} en la lista: ${p.sinTocar.length === 1 ? 'se queda' : 'se quedan'} como ${p.sinTocar.length === 1 ? 'está' : 'están'}.${conMovs ? ` Las ${conMovs} que tienen movimientos te las enseño en Ajustes como «Sin colocar».` : ''}
      <details><summary>Ver cuáles</summary>${p.sinTocar.map((c) => esc(C.textoRuta(p.categorias, c.id))).join(', ')}</details>`);
  }
  if (ignoradas.length) {
    cambios.push(`${plural(ignoradas.length, 'línea no se usa', 'líneas no se usan')}: ${ignoradas.length === 1 ? 'es demasiado larga' : 'son demasiado largas'} para ser un nombre.
      <details><summary>Ver cuáles</summary>${ignoradas.map(esc).join('<br>')}</details>`);
  }
  cambios.push(p.fusiones.length
    ? 'No se borra ningún movimiento. Solo desaparecen las categorías que se juntan en otra.'
    : 'No se borra ninguna categoría ni ningún movimiento.');
  const etiqueta = (f) => {
    const junta = f.juntadas.length ? ` · junta ${f.juntadas.map((n) => `«${esc(n)}»`).join(', ')}` : '';
    if (f.estado === 'nueva') return `<span class="etq nueva">nueva${junta}</span>`;
    const n = usos.get(f.id) || 0;
    const como = f.antes ? ` (era «${esc(f.antes)}»)` : '';
    return `<span class="etq">ya la tenías${como}${n ? ` · ${plural(n, 'movimiento', 'movimientos')}` : ''}${junta}</span>`;
  };
  const arbol = (tipo) => p.filas.filter((f) => f.tipo === tipo)
    .map((f) => `<li class="nivel-${f.nivel}"><span>${esc(f.nombre)}</span>${etiqueta(f)}</li>`).join('');
  const gastos = arbol('gasto');
  const ingresos = arbol('ingreso');
  $('#lista-resumen').innerHTML = `
    <p class="explica">Así quedará. Revísalo y dale a <strong>Aplicar</strong>.</p>
    <ul class="lista-cambios">${cambios.map((c) => `<li>${c}</li>`).join('')}</ul>
    ${gastos ? `<h3 class="grupo-titulo">Gastos</h3><ul class="arbol">${gastos}</ul>` : ''}
    ${ingresos ? `<h3 class="grupo-titulo">Ingresos</h3><ul class="arbol">${ingresos}</ul>` : ''}`;
  $('#lista-paso1').hidden = true;
  $('#lista-paso2').hidden = false;
  $('#dlg-lista').scrollTop = 0;
}

function cancelarLista() {
  planLista = null;
  $('#lista-paso2').hidden = true;
  $('#lista-paso1').hidden = false;
}

function aplicarLista() {
  if (!planLista) return;
  const antes = { categorias: datos.categorias, movimientos: datos.movimientos, sinColocar: datos.sinColocar };
  const conMovs = new Set(planLista.movimientos.map((m) => m.categoria));
  datos.categorias = planLista.categorias;
  datos.movimientos = planLista.movimientos;
  // Las que no están en la lista y tienen movimientos: se marcan para que sepa cuáles le falta colocar.
  datos.sinColocar = planLista.sinTocar.filter((c) => conMovs.has(c.id)).map((c) => c.id);
  if (!guardar()) { Object.assign(datos, antes); return; }
  olvidarCategoriasQuitadas();
  planLista = null;
  $('#dlg-lista').close();
  aviso('Categorías organizadas');
  pintar();
}

// ---------- Cuentas ----------

function abrirCuenta(id = null) {
  editandoCuenta = id;
  const c = id ? datos.cuentas.find((x) => x.id === id) : null;
  $('#dlg-cuenta-titulo').textContent = c ? 'Editar cuenta' : 'Nueva cuenta';
  $('#cuenta-nombre').value = c ? c.nombre : '';
  document.querySelector(`#form-cuenta input[name="cuenta-tipo"][value="${c ? c.tipo : 'efectivo'}"]`).checked = true;
  $('#cuenta-saldo').value = c && c.saldoInicial ? (c.saldoInicial < 0 ? '-' : '') + C.importeEditable(Math.abs(c.saldoInicial)) : '';
  pintarMonedaCuenta(c?.moneda || datos.moneda);
  // "Poner el saldo de hoy": solo en una cuenta que ya existe (en una nueva, lo de partida ya es lo de hoy).
  $('#cuenta-hoy-bloque').hidden = !c;
  $('#cuenta-hoy').value = '';
  $('#cuenta-saldo-etiqueta').textContent = c ? 'Saldo de partida' : 'Cuánto tiene ahora (saldo de partida)';
  $('#cuenta-saldo-explica').textContent = c
    ? 'Lo que había antes de todo lo apuntado. Si no lo sabes, no pasa nada: usa “Poner el saldo de hoy” y la app lo calcula.'
    : 'Pon lo que hay hoy en la cuenta. Si es una deuda (tarjeta de crédito), con un menos delante: -2000. Desde ahí la app suma y resta lo que apuntes.';
  if (c) {
    const f = C.saldosPorCuenta(datos.movimientos, datos.cuentas, datos.moneda, datos.transferencias).find((x) => x.cuenta.id === c.id);
    $('#cuenta-hoy-ahora').textContent = `Ahora la app dice que tiene ${cifraSaldo(f.saldo, f.moneda)}.`;
    pintarAvisoHoy(f.sinConvertir);
  }
  $('#cuenta-borrar').hidden = !c;
  $('#cuenta-a-deuda').hidden = !c;
  $('#cuenta-deuda-bloque').hidden = true;
  $('#cuenta-error').hidden = true;
  $('#dlg-cuenta').showModal();
  if (!c) setTimeout(() => $('#cuenta-nombre').focus(), 50);
}

function pintarMonedaCuenta(moneda) {
  $('#cuenta-moneda').innerHTML = Object.keys(C.MONEDAS)
    .map((cod) => `<label><input type="radio" name="cuenta-moneda" value="${cod}" ${cod === moneda ? 'checked' : ''}><span>${cod}</span></label>`).join('');
}

const cifraSaldo = (c, mon) => `${c < 0 ? '−' : ''}${C.formatoMoneda(Math.abs(c), mon)}`;

function textoSinContar(n) {
  return `${plural(n, 'movimiento', 'movimientos')} en otra moneda sin tipo de cambio no se pueden contar. Cuando les pongas el tipo de cambio, el saldo de esta cuenta cambiará.`;
}

function pintarAvisoHoy(sinConvertir) {
  const a = $('#cuenta-hoy-aviso');
  a.textContent = sinConvertir ? `Ojo: ${textoSinContar(sinConvertir)}` : '';
  a.hidden = !sinConvertir;
}

// Con `desdeHoy` (botón "Poner el saldo de hoy") exige lo de hoy; con Guardar, si lo escribió, también lo usa.
async function guardarCuenta({ desdeHoy = false } = {}) {
  const nombre = $('#cuenta-nombre').value.trim().slice(0, 40);
  const err = $('#cuenta-error');
  const fallo = (texto) => { err.textContent = texto; err.hidden = false; };
  if (!nombre) return fallo('Ponle un nombre.');
  const tipo = document.querySelector('#form-cuenta input[name="cuenta-tipo"]:checked').value;
  const moneda = document.querySelector('#cuenta-moneda input:checked')?.value || datos.moneda;
  const textoHoy = editandoCuenta ? $('#cuenta-hoy').value.trim() : '';
  if (desdeHoy && !textoHoy) { $('#cuenta-hoy').focus(); return fallo('Escribe primero lo que tienes hoy en esta cuenta.'); }
  let saldoInicial;
  let hoy = null;
  let sinContar = 0;
  if (textoHoy) {
    hoy = C.parseSaldo(textoHoy);
    if (hoy == null) return fallo('Lo que tienes hoy no se entiende. Escribe solo el número, por ejemplo 1500 o -2000.');
    const r = C.saldoDePartidaPara(editandoCuenta, hoy, datos.movimientos, datos.cuentas, datos.moneda, datos.transferencias, moneda);
    if (!r) return fallo('No encuentro esta cuenta. Cierra y vuelve a abrirla.');
    saldoInicial = r.saldoInicial;
    sinContar = r.sinConvertir;
  } else {
    const textoSaldo = $('#cuenta-saldo').value.trim();
    saldoInicial = textoSaldo ? C.parseSaldo(textoSaldo) : 0;
    if (saldoInicial == null) return fallo('El saldo no se entiende. Escribe solo el número, por ejemplo 1500 o -2000.');
  }
  if (editandoCuenta) {
    const c = datos.cuentas.find((x) => x.id === editandoCuenta);
    if (c) Object.assign(c, { nombre, tipo, moneda, saldoInicial });
  } else {
    datos.cuentas.push({ id: C.nuevoId(), nombre, tipo, moneda, saldoInicial });
  }
  if (!guardar()) return;
  $('#dlg-cuenta').close();
  pintar();
  if (hoy == null) return aviso('Cuenta guardada');
  if (!sinContar) return aviso(`Listo: hoy tiene ${cifraSaldo(hoy, moneda)}`);
  await confirmar({
    titulo: 'Saldo de hoy puesto',
    texto: `${nombre} queda hoy en ${cifraSaldo(hoy, moneda)}. Ojo: ${textoSinContar(sinContar)}`,
    si: 'Entendido', peligro: false, soloAceptar: true,
  });
}

/** Qué pasa con los movimientos y pasos entre cuentas de una cuenta que se quita, en palabras de la persona. */
function textoQuitarCuenta(id) {
  const usos = datos.movimientos.filter((m) => m.cuenta === id).length;
  const pasos = datos.transferencias.filter((t) => t.desde === id || t.hacia === id).length;
  return (usos
    ? `Tiene ${usos} movimiento${usos === 1 ? '' : 's'}. No se borran: quedarán «Sin cuenta».`
    : 'No tiene movimientos.')
    + (pasos ? ` Tiene también ${plural(pasos, 'paso', 'pasos')} entre cuentas: se quedan, con «Sin cuenta» en su lugar.` : '');
}

/** Quita la cuenta: sus movimientos y pasos entre cuentas se quedan, con «Sin cuenta». No guarda. */
function quitarCuenta(id) {
  datos.cuentas = datos.cuentas.filter((x) => x.id !== id);
  for (const m of datos.movimientos) if (m.cuenta === id) m.cuenta = null;
  for (const t of datos.transferencias) { if (t.desde === id) t.desde = null; if (t.hacia === id) t.hacia = null; }
  if (ultimaCuenta === id) ultimaCuenta = null;
}

/** "3 movimientos y 1 paso entre cuentas", en palabras de la persona. */
function textoCuantos(movs, pasos) {
  const partes = [];
  if (movs) partes.push(plural(movs, 'movimiento', 'movimientos'));
  if (pasos) partes.push(plural(pasos, 'paso entre cuentas', 'pasos entre cuentas'));
  return partes.join(' y ');
}

// Elegir una cuenta en #dlg-a-cuenta (v0.26). Devuelve el id elegido, o null si se cierra sin elegir.
let alElegirCuenta = null;
function elegirCuenta({ titulo, texto, si = 'Seguir', excepto = null }) {
  const dlg = $('#dlg-a-cuenta');
  const opciones = datos.cuentas.filter((c) => c.id !== excepto);
  $('#a-cuenta-titulo').textContent = titulo;
  $('#a-cuenta-texto').textContent = texto;
  $('#a-cuenta-destino').innerHTML = `<option value="">Elige una…</option>`
    + opciones.map((c) => `<option value="${esc(c.id)}">${esc(emojiCuenta(c))} ${esc(c.nombre)}</option>`).join('');
  if (opciones.length === 1) $('#a-cuenta-destino').value = opciones[0].id;
  $('#a-cuenta-ok').textContent = si;
  $('#a-cuenta-error').hidden = true;
  return new Promise((resolver) => {
    let elegida = null;
    alElegirCuenta = () => {
      const v = $('#a-cuenta-destino').value;
      if (!v) { $('#a-cuenta-error').textContent = 'Elige una cuenta.'; $('#a-cuenta-error').hidden = false; return; }
      elegida = v;
      dlg.close();
    };
    dlg.addEventListener('close', () => { alElegirCuenta = null; resolver(elegida); }, { once: true });
    dlg.showModal();
  });
}

let listaSinCuentaAbierta = false; // para volver a la lista «Sin cuenta» tras abrir uno de sus movimientos

/**
 * La lista de lo que está «Sin cuenta» (v0.27): se ve antes de pasarlo a una cuenta. Tocar uno lo abre (ahí se le
 * puede poner su cuenta); abajo, "Asignar todos a una cuenta".
 */
function verSinCuenta() {
  listaSinCuentaAbierta = true;
  const lista = C.listaSinCuenta(datos.movimientos, datos.transferencias, datos.cuentas);
  const s = C.contarSinCuenta(datos.movimientos, datos.transferencias, datos.cuentas);
  $('#sin-cuenta-texto').textContent = lista.length
    ? `${textoCuantos(s.movimientos, s.pasos)} sin cuenta, de cualquier mes. Toca uno para verlo o ponerle su cuenta. O pásalos todos a la vez con el botón de abajo.`
    : '';
  const html = lista.map((m) => {
    const fecha = C.fechaDMA(m.fecha);
    if (m.esTrans) {
      const importe = m.monedaSale === m.monedaLlega && m.sale === m.llega
        ? C.formatoMoneda(m.sale, m.monedaSale)
        : `${C.formatoMoneda(m.sale, m.monedaSale)} → ${C.formatoMoneda(m.llega, m.monedaLlega)}`;
      return `<li><button type="button" class="mov transferencia" data-accion="editar-trans-sin-cuenta" data-id="${esc(m.id)}">
        <span class="emoji" aria-hidden="true">🔁</span>
        <span class="texto">
          <span class="titulo">${esc(`${cuenta(m.desde).nombre} → ${cuenta(m.hacia).nombre}`)}</span>
          <span class="detalle">${esc(`${fecha} · Paso entre cuentas${m.nota ? ` · ${m.nota}` : ''}`)}</span>
        </span>
        <span class="importe trans">${esc(importe)}</span>
      </button></li>`;
    }
    const c = categoria(m.categoria);
    const ruta = c.id ? rutaDe(c.id) : c.nombre;
    const tipo = m.tipo === 'ingreso' ? 'Ingreso' : 'Gasto';
    const signo = m.tipo === 'ingreso' ? '+' : '−';
    return `<li><button type="button" class="mov" data-accion="editar-mov-sin-cuenta" data-id="${esc(m.id)}">
      <span class="emoji" aria-hidden="true">${esc(c.id ? emojiDe(c) : c.emoji)}</span>
      <span class="texto">
        <span class="titulo">${esc(m.nota || ruta)}</span>
        <span class="detalle">${esc(`${fecha} · ${m.nota ? `${ruta} · ` : ''}${tipo}`)}</span>
      </span>
      <span class="importe ${m.tipo}">${signo}${esc(C.formatoMoneda(m.importe, m.moneda || datos.moneda))}</span>
    </button></li>`;
  }).join('');
  $('#sin-cuenta-lista').innerHTML = lista.length ? `<ul class="lista">${html}</ul>` : '<p class="subtitulo">Ya no queda nada sin cuenta.</p>';
  $('#sin-cuenta-acciones').hidden = !lista.length;
  const p = pendienteDeshacer();
  $('#sin-cuenta-deshacer').hidden = !p;
  if (p) $('#sin-cuenta-deshacer-texto').textContent = `La última vez pasaste ${textoCuantos(p.n, p.pasos)} a «${p.nombre}». Si te equivocaste, deshazlo y vuelve${p.n + p.pasos === 1 ? '' : 'n'} aquí.`;
  if (!$('#dlg-sin-cuenta').open) $('#dlg-sin-cuenta').showModal();
}

/** Desde la lista «Sin cuenta»: pasa todo a una cuenta y, si se echa atrás, vuelve a la lista. */
async function asignarTodosSinCuenta() {
  listaSinCuentaAbierta = false;
  $('#dlg-sin-cuenta').close();
  if (!(await asignarSinCuenta())) verSinCuenta();
}

/** Pasa todo lo que está sin cuenta a la que se elija. Devuelve true si se pasó (o no quedaba nada). */
async function asignarSinCuenta() {
  const s = C.contarSinCuenta(datos.movimientos, datos.transferencias, datos.cuentas);
  if (!s.movimientos && !s.pasos) { pintar(); return true; }
  if (!datos.cuentas.length) {
    await confirmar({
      titulo: 'Primero, una cuenta',
      texto: 'Para pasar estos movimientos a una cuenta, primero crea una en Ajustes, en Cuentas.',
      si: 'Entendido', peligro: false, soloAceptar: true,
    });
    return true;
  }
  const destino = await elegirCuenta({
    titulo: 'Pasar a una cuenta',
    texto: `Hay ${textoCuantos(s.movimientos, s.pasos)} sin cuenta. Elige a qué cuenta van y dejarán de salir como «Sin cuenta».`,
  });
  if (!destino) return false;
  const r = C.pasarACuenta(datos.movimientos, datos.transferencias, datos.cuentas, destino);
  if (!r) return false;
  const nombre = cuenta(destino).nombre;
  if (!r.n && !r.pasos) { aviso(`No hay nada que pasar a «${nombre}»`); return false; }
  const ok = await confirmar({
    titulo: `¿Pasar ${textoCuantos(r.n, r.pasos)} a «${nombre}»?`,
    texto: `Todo lo que ahora sale como «Sin cuenta» pasa a «${nombre}», y su saldo cambiará con lo que suman. Si luego alguno no era de ahí, lo cambias tocándolo en Movimientos.`,
    si: 'Sí, pasarlos',
    peligro: false,
  });
  if (!ok) return false;
  const antes = { movimientos: datos.movimientos, transferencias: datos.transferencias };
  datos.movimientos = r.movimientos;
  datos.transferencias = r.transferencias;
  if (!guardar()) { Object.assign(datos, antes); return false; }
  apuntarAsignacion(antes.movimientos, antes.transferencias, destino, `Listo: ${textoCuantos(r.n, r.pasos)} en «${nombre}»`);
  pintar();
  return true;
}

async function borrarCuenta() {
  const id = editandoCuenta;
  const c = datos.cuentas.find((x) => x.id === id);
  $('#dlg-cuenta').close();
  // Si tiene movimientos y hay otra cuenta, se pasan a esa antes de borrar: así no queda nada «Sin cuenta» (v0.26).
  const usos = datos.movimientos.filter((m) => m.cuenta === id).length;
  const pasos = datos.transferencias.filter((t) => t.desde === id || t.hacia === id).length;
  if (c && (usos || pasos) && datos.cuentas.some((x) => x.id !== id)) {
    const destino = await elegirCuenta({
      titulo: `¿Borrar «${c.nombre}»?`,
      texto: `Tiene ${textoCuantos(usos, pasos)}. No se borran: elige a qué cuenta pasan, y luego se borra «${c.nombre}».`,
      excepto: id,
    });
    if (!destino) { abrirCuenta(id); return; }
    const r = C.pasarACuenta(datos.movimientos, datos.transferencias, datos.cuentas, destino, id);
    if (!r) { abrirCuenta(id); return; }
    const nombre = cuenta(destino).nombre;
    const seguro = await confirmar({
      titulo: `¿Borrar «${c.nombre}»?`,
      texto: `Sus ${textoCuantos(r.n, r.pasos)} pasan a «${nombre}», y el saldo de «${nombre}» cambiará con lo que suman.`
        + (r.mismos ? ` Lo que pasaste entre «${c.nombre}» y «${nombre}» sigue contando en «${nombre}».` : ''),
      si: 'Borrar',
    });
    if (!seguro) { abrirCuenta(id); return; }
    datos.movimientos = r.movimientos;
    datos.transferencias = r.transferencias;
    quitarCuenta(id);
    guardar();
    aviso(`Cuenta borrada: lo suyo está en «${nombre}»`);
    pintar();
    return;
  }
  const ok = await confirmar({
    titulo: `¿Borrar «${c ? c.nombre : ''}»?`,
    texto: textoQuitarCuenta(id),
    si: 'Borrar',
  });
  if (!ok) { abrirCuenta(id); return; }
  quitarCuenta(id);
  guardar();
  aviso('Cuenta borrada');
  pintar();
}

// "Pasar a Deudas": la cuenta se convierte en una deuda con su nombre y su moneda. Lo que se debe se propone con el
// saldo de la cuenta si es negativo; si no, hay que escribirlo.
function mostrarCuentaADeuda() {
  const c = datos.cuentas.find((x) => x.id === editandoCuenta);
  if (!c) return;
  const f = C.saldosPorCuenta(datos.movimientos, datos.cuentas, datos.moneda, datos.transferencias).find((x) => x.cuenta.id === c.id);
  const p = C.deudaDesdeCuenta(c, f ? f.saldo : 0, datos.moneda);
  $('#cuenta-a-deuda').hidden = true;
  $('#cuenta-deuda-bloque').hidden = false;
  $('#cuenta-deuda-error').hidden = true;
  $('#cuenta-deuda-etiqueta').textContent = `Cuánto debes hoy (en ${nombreCorto[p.moneda] || p.moneda})`;
  $('#cuenta-deuda-importe').value = p.propuesto ? C.importeEditable(p.propuesto) : '';
  $('#cuenta-deuda-explica').textContent = p.propuesto
    ? 'Es lo que la cuenta marca hoy en negativo. Si no es lo que debes, cámbialo.'
    : 'Esta cuenta no está en negativo, así que escribe tú cuánto debes.';
  setTimeout(() => $('#cuenta-deuda-importe').focus(), 50);
}

async function pasarCuentaADeuda() {
  const id = editandoCuenta;
  const c = datos.cuentas.find((x) => x.id === id);
  if (!c) return;
  const inicial = C.parseImporte($('#cuenta-deuda-importe').value);
  if (inicial == null) {
    $('#cuenta-deuda-error').textContent = 'Escribe cuánto debes (mayor que cero), por ejemplo 1500.';
    $('#cuenta-deuda-error').hidden = false;
    return;
  }
  const moneda = c.moneda || datos.moneda;
  $('#dlg-cuenta').close();
  const ok = await confirmar({
    titulo: `¿Pasar «${c.nombre}» a Deudas?`,
    texto: `Se apunta la deuda «${c.nombre}» con ${C.formatoMoneda(inicial, moneda)} por pagar y la cuenta desaparece. ${textoQuitarCuenta(id)} La deuda la verás en el Resumen, y tocándola apuntas cada abono.`,
    si: 'Pasar a Deudas',
    peligro: false,
  });
  if (!ok) { abrirCuenta(id); mostrarCuentaADeuda(); $('#cuenta-deuda-importe').value = C.importeEditable(inicial); return; }
  datos.deudas.push({ id: C.nuevoId(), nombre: c.nombre, moneda, inicial, nota: '', creado: Date.now(), abonos: [] });
  quitarCuenta(id);
  if (!guardar()) return;
  vista = 'resumen';
  aviso(`Listo: «${c.nombre}» ya está en Deudas`);
  pintar();
}

// ---------- Deudas ----------
// En el Resumen, debajo del saldo de cada cuenta. No son cuentas: no cuentan como gasto ni ingreso ni tocan saldos.

const deuda = (id) => datos.deudas.find((d) => d.id === id);
const cifraDeuda = (d) => C.formatoMoneda(C.quedaDeuda(d), d.moneda);

function tarjetaDeudas() {
  const { pendientes, pagadas } = C.ordenarDeudas(datos.deudas);
  const fila = (d) => {
    const pagada = C.deudaPagada(d);
    const abonado = C.abonadoDeuda(d);
    const detalle = pagada ? `Eran ${C.formatoMoneda(d.inicial, d.moneda)}`
      : abonado ? `Eran ${C.formatoMoneda(d.inicial, d.moneda)} · llevas ${C.formatoMoneda(abonado, d.moneda)} abonado`
        : 'Sin abonos todavía';
    return `
    <button type="button" class="cat-edit${pagada ? ' pagada' : ''}" data-accion="editar-deuda" data-id="${esc(d.id)}">
      <span class="texto"><span class="nombre-deuda">${esc(d.nombre)}</span><br><span class="detalle">${esc(detalle)}</span></span>
      <span class="importe ${pagada ? 'ingreso' : 'gasto'}">${pagada ? 'Pagada' : esc(cifraDeuda(d))}</span>
      <span class="flecha" aria-hidden="true">›</span>
    </button>`;
  };
  let html = `<div class="tarjeta"><h2>Deudas</h2>
    <p class="explica">${datos.deudas.length
    ? 'Lo que queda por pagar de cada una. Toca una para apuntar un abono.'
    : 'Lo que debes (un préstamo, el carro…), con lo que queda por pagar. No cuenta como gasto ni cambia tus cuentas.'}</p>`;
  html += pendientes.map(fila).join('');
  const totales = C.totalesDeudas(datos.deudas);
  if (pendientes.length > 1) html += `<p class="subtitulo">Total que debes: <strong>${esc(totales.map((t) => C.formatoMoneda(t.queda, t.moneda)).join(' + '))}</strong></p>`;
  if (pagadas.length) html += `<h3 class="grupo-titulo">Pagadas</h3>${pagadas.map(fila).join('')}`;
  html += `<button type="button" class="boton-linea" data-accion="nueva-deuda">+ Añadir deuda</button></div>`;
  return html;
}

function abrirDeuda(id = null) {
  editandoDeuda = id;
  const d = id ? deuda(id) : null;
  if (id && !d) { editandoDeuda = null; return; }
  $('#dlg-deuda-titulo').textContent = d ? d.nombre : 'Nueva deuda';
  $('#deuda-ficha').hidden = !d;
  $('#deuda-borrar').hidden = !d;
  $('#deuda-error').hidden = true;
  $('#deuda-nombre').value = d ? d.nombre : '';
  $('#deuda-inicial').value = d ? C.importeEditable(d.inicial) : '';
  $('#deuda-nota').value = d ? d.nota : '';
  $('#deuda-inicial-etiqueta').textContent = d ? 'Cuánto debías al apuntarla' : 'Cuánto debes hoy';
  pintarMonedaDeuda(d ? d.moneda : datos.moneda);
  if (d) pintarFichaDeuda(d);
  $('#dlg-deuda').showModal();
  if (!d) setTimeout(() => $('#deuda-nombre').focus(), 50);
}

function pintarMonedaDeuda(moneda) {
  $('#deuda-moneda').innerHTML = Object.keys(C.MONEDAS)
    .map((cod) => `<label><input type="radio" name="deuda-moneda" value="${cod}" ${cod === moneda ? 'checked' : ''}><span>${cod}</span></label>`).join('');
}

function pintarFichaDeuda(d) {
  const pagada = C.deudaPagada(d);
  const abonado = C.abonadoDeuda(d);
  const deMas = C.deMasDeuda(d);
  $('#deuda-queda-etiqueta').textContent = pagada ? 'Ya está pagada' : 'Queda por pagar';
  $('#deuda-queda').textContent = pagada ? 'Pagada' : cifraDeuda(d);
  $('#deuda-queda').classList.toggle('pagada', pagada);
  $('#deuda-cuentas').textContent = `Debías ${C.formatoMoneda(d.inicial, d.moneda)} y llevas ${C.formatoMoneda(abonado, d.moneda)} abonado.`
    + (deMas ? ` Abonaste ${C.formatoMoneda(deMas, d.moneda)} de más.` : '');
  const abonos = C.abonosOrdenados(d);
  const restado = (a) => {
    const m = a.movimiento && datos.movimientos.find((x) => x.id === a.movimiento);
    return m ? `restado de ${cuenta(m.cuenta).nombre}` : '';
  };
  $('#deuda-abonos').innerHTML = abonos.length ? abonos.map((a) => {
    const detalle = [a.nota, restado(a)].filter(Boolean).join(' · ');
    return `
    <li class="abono-fila">
      <span class="texto">${esc(C.fechaDMA(a.fecha))}${detalle ? `<span class="detalle">${esc(detalle)}</span>` : ''}</span>
      <span class="importe">${esc(C.formatoMoneda(a.importe, d.moneda))}</span>
      <button type="button" class="quitar" data-accion="borrar-abono" data-id="${esc(a.id)}" aria-label="Borrar este abono">✕</button>
    </li>`;
  }).join('') : '<li class="subtitulo">Ninguno todavía.</li>';
}

function guardarDeuda() {
  const nombre = $('#deuda-nombre').value.trim().slice(0, 40);
  const inicial = C.parseImporte($('#deuda-inicial').value);
  const err = $('#deuda-error');
  const fallo = C.comprobarDeuda({ nombre, inicial });
  if (fallo) { err.textContent = fallo; err.hidden = false; return; }
  const campos = {
    nombre, inicial,
    moneda: document.querySelector('#deuda-moneda input:checked')?.value || datos.moneda,
    nota: $('#deuda-nota').value.trim().slice(0, 200),
  };
  const d = editandoDeuda ? deuda(editandoDeuda) : null;
  if (d) Object.assign(d, campos);
  else datos.deudas.push({ id: C.nuevoId(), creado: Date.now(), abonos: [], ...campos });
  if (!guardar()) return;
  $('#dlg-deuda').close();
  aviso(d ? 'Cambios guardados' : 'Deuda apuntada');
  pintar();
}

async function borrarDeuda() {
  const id = editandoDeuda;
  const d = deuda(id);
  if (!d) return;
  const conGasto = d.abonos.filter((a) => a.movimiento && datos.movimientos.some((m) => m.id === a.movimiento)).length;
  $('#dlg-deuda').close();
  const ok = await confirmar({
    titulo: `¿Borrar la deuda «${d.nombre}»?`,
    texto: `${d.abonos.length ? `Se borra con ${d.abonos.length === 1 ? 'su abono' : `sus ${d.abonos.length} abonos`}.` : 'Se borra.'} No se puede deshacer.`
      + (conGasto ? ` Los gastos que apuntaste en tus cuentas al abonar se quedan.` : ''),
    si: 'Borrar',
  });
  if (!ok) { abrirDeuda(id); return; }
  datos.deudas = datos.deudas.filter((x) => x.id !== id);
  guardar();
  aviso('Deuda borrada');
  pintar();
}

function abrirAbono() {
  const d = deuda(editandoDeuda);
  if (!d) return;
  volverADeuda = true;
  $('#dlg-deuda').close();
  $('#abono-queda').textContent = C.deudaPagada(d) ? `«${d.nombre}» ya está pagada.` : `De «${d.nombre}» quedan ${cifraDeuda(d)} por pagar.`;
  $('#abono-importe-etiqueta').textContent = `Cuánto abonas (en ${nombreCorto[d.moneda] || d.moneda})`;
  $('#abono-importe').value = '';
  $('#abono-fecha').value = C.hoyISO();
  $('#abono-nota').value = '';
  $('#abono-con-gasto').checked = false;
  $('#abono-gasto').hidden = true;
  $('#abono-cuenta').innerHTML = `<option value="">Elige una…</option>${datos.cuentas.map((c) => `<option value="${esc(c.id)}">${esc(c.nombre)}</option>`).join('')}`;
  const cats = C.ordenArbol(datos.categorias, 'gasto').filter((f) => !f.categoria.archivada);
  $('#abono-categoria').innerHTML = `<option value="">Sin categoría (la pones luego)</option>${cats.map((f) => `<option value="${esc(f.categoria.id)}">${esc(C.textoRuta(datos.categorias, f.categoria.id))}</option>`).join('')}`;
  $('#abono-error').hidden = true;
  $('#dlg-abono').showModal();
  setTimeout(() => $('#abono-importe').focus(), 50);
}

function guardarAbono() {
  const d = deuda(editandoDeuda);
  if (!d) return;
  const importe = C.parseImporte($('#abono-importe').value);
  const fecha = $('#abono-fecha').value;
  const conGasto = $('#abono-con-gasto').checked;
  const cuentaId = conGasto ? $('#abono-cuenta').value : null;
  const err = $('#abono-error');
  const fallo = C.comprobarAbono({ importe, fecha, cuenta: cuentaId, conGasto });
  if (fallo) { err.textContent = fallo; err.hidden = false; return; }
  const { abono, movimiento } = C.nuevoAbono(d, { importe, fecha, nota: $('#abono-nota').value },
    { cuenta: cuentaId, categoria: conGasto ? $('#abono-categoria').value : null });
  d.abonos.push(abono);
  if (movimiento) datos.movimientos.push(movimiento);
  if (!guardar()) {
    d.abonos = d.abonos.filter((a) => a !== abono);
    if (movimiento) datos.movimientos = datos.movimientos.filter((m) => m !== movimiento);
    return;
  }
  volverADeuda = false; // se vuelve aquí mismo a la ficha, ya con el abono
  $('#dlg-abono').close();
  aviso(C.deudaPagada(d) ? `Listo: «${d.nombre}» ya está pagada` : `Abono apuntado: quedan ${cifraDeuda(d)}`);
  pintar();
  abrirDeuda(d.id);
}

async function borrarAbono(idAbono) {
  const id = editandoDeuda;
  const d = deuda(id);
  const a = d && d.abonos.find((x) => x.id === idAbono);
  if (!a) return;
  const mov = a.movimiento ? datos.movimientos.find((m) => m.id === a.movimiento) : null;
  $('#dlg-deuda').close();
  const ok = await confirmar({
    titulo: '¿Borrar este abono?',
    texto: `El abono de ${C.formatoMoneda(a.importe, d.moneda)} del ${C.fechaDMA(a.fecha)} se borra y la deuda vuelve a subir en esa cantidad.`
      + (mov ? ` También se borra el gasto que se apuntó en «${cuenta(mov.cuenta).nombre}».` : ''),
    si: 'Borrar',
  });
  if (ok) {
    d.abonos = d.abonos.filter((x) => x.id !== idAbono);
    if (mov) datos.movimientos = datos.movimientos.filter((m) => m.id !== mov.id);
    guardar();
    aviso('Abono borrado');
    pintar();
  }
  abrirDeuda(id);
}

// ---------- Rejilla de meses (v0.40) ----------
// Doce casillas, una por mes de un año, con flechas para pasar de año y «Pegar una lista de meses». Lo escrito se
// guarda en un borrador (mes -> texto) para no perderlo al cambiar de año. La usan el presupuesto de una categoría
// y el gasto previsto de la Proyección.
const rejillas = {}; // nombre -> { año, borrador: Map(mes -> texto) }
const contRejilla = (nombre) => document.querySelector(`.rejilla[data-rejilla="${nombre}"]`);

/** `valores`: { mes: céntimos } ya guardados; `textos`: un borrador a medias (Map) que manda sobre ellos. */
function abrirRejilla(nombre, valores, textos = null) {
  const borrador = textos ? new Map(textos)
    : new Map(Object.entries(valores || {}).map(([k, v]) => [k, v ? C.importeEditable(v) : '0']));
  rejillas[nombre] = { año: añoDeHoy(), borrador };
  contRejilla(nombre).innerHTML = `
    <div class="rejilla-cab">
      <button type="button" class="icono" data-accion="rej-año" data-rejilla="${nombre}" data-n="-1" aria-label="Año anterior">‹</button>
      <span class="rejilla-año"></span>
      <button type="button" class="icono" data-accion="rej-año" data-rejilla="${nombre}" data-n="1" aria-label="Año siguiente">›</button>
    </div>
    <div class="esp-meses rejilla-casillas"></div>
    <button type="button" class="boton-linea" data-accion="rej-pegar" data-rejilla="${nombre}">Pegar una lista de meses</button>
    <div class="rejilla-pegar" hidden>
      <textarea rows="6" placeholder="enero 2027   $1,000&#10;febrero 2027   $1,200&#10;..."></textarea>
      <p class="explica">Una línea por mes, con el mes, el año y la cantidad. Lo que pongas entre paréntesis no se tiene en cuenta.</p>
      <button type="button" class="boton" data-accion="rej-rellenar" data-rejilla="${nombre}">Rellenar los meses</button>
    </div>
    <p class="error rejilla-error" hidden></p>`;
  pintarRejilla(nombre);
}

function pintarRejilla(nombre) {
  const r = rejillas[nombre];
  const cont = contRejilla(nombre);
  cont.querySelector('.rejilla-año').textContent = C.nombreAño(r.año);
  cont.querySelector('.rejilla-casillas').innerHTML = C.mesesDelAño(r.año).map((k) => `
    <label class="campo esp-mes">
      <span>${esc(C.nombreMes(k))}</span>
      <input data-mes="${k}" inputmode="decimal" autocomplete="off" placeholder="Lo habitual" value="${esc(r.borrador.get(k) || '')}">
    </label>`).join('');
}

function moverRejilla(nombre, n) {
  const r = rejillas[nombre];
  r.año = C.moverMes(r.año, 12 * n);
  pintarRejilla(nombre);
}

/** Rellena el borrador con una lista pegada ("enero 2027  $1,000"), de cualquier año, y enseña el año del primero. */
function rellenarRejilla(nombre) {
  const r = rejillas[nombre];
  const cont = contRejilla(nombre);
  const err = cont.querySelector('.rejilla-error');
  const { porMes, noLeidas } = C.leerListaMeses(cont.querySelector('textarea').value, Number(r.año.slice(0, 4)));
  const meses = Object.keys(porMes).sort();
  if (!meses.length) {
    err.textContent = 'No he entendido la lista. Pon una línea por mes, por ejemplo: enero 2027 $1,000';
    err.hidden = false;
    return;
  }
  err.hidden = true;
  for (const k of meses) r.borrador.set(k, porMes[k] ? C.importeEditable(porMes[k]) : '0');
  r.año = C.inicioDelAño(meses[0], datos.inicioAño);
  cont.querySelector('.rejilla-pegar').hidden = true;
  cont.querySelector('textarea').value = '';
  pintarRejilla(nombre);
  const notas = [];
  const fuera = meses.filter((k) => !C.enAño(k, r.año)).length;
  if (fuera) notas.push(`${fuera} en otro año: usa las flechas para verlos`);
  if (noLeidas.length) notas.push(`${noLeidas.length} línea${noLeidas.length === 1 ? '' : 's'} sin entender`);
  aviso(`Rellenados ${meses.length} meses${notas.length ? ` (${notas.join(', ')})` : ''}. Revisa y dale a Guardar`);
}

/** Lo escrito en la rejilla: { porMes: { mes: importe | null } } o { error } con el mes que no se entiende. */
function leerRejilla(nombre) {
  const porMes = {};
  for (const [k, texto] of rejillas[nombre].borrador) {
    const txt = String(texto).trim();
    if (!txt) { porMes[k] = null; continue; }
    const v = C.parseImporteOCero(txt);
    if (v == null) return { error: `En ${C.nombreMes(k).toLowerCase()} pon un importe, o déjalo vacío.` };
    porMes[k] = v;
  }
  return { porMes };
}

// ---------- Proyección (v0.40) ----------
// Cuánto dinero tendrá al cerrar cada mes: lo de hoy + lo que espera ingresar − lo que prevé gastar, por moneda.

/** El dinero de hoy por moneda: lo mismo que «Tienes hoy» del Resumen. */
function saldosHoyPorMoneda() {
  const saldos = {};
  for (const f of C.saldosPorCuenta(datos.movimientos, datos.cuentas, datos.moneda, datos.transferencias)) {
    saldos[f.moneda] = (saldos[f.moneda] || 0) + f.saldo;
  }
  return saldos;
}

// Juan (21/12/2026): con más de una moneda, la Proyección y «Al cerrar» van juntos en dólares.
function calcularProyeccion(n) {
  const r = proyeccionPorMoneda(n);
  if (r.monedas.length < 2) return r;
  return C.proyeccionEnDolares(r, C.tasasDeTodo(datos.movimientos, datos.transferencias), C.claveMes(C.hoyISO()));
}

function proyeccionPorMoneda(n) {
  return C.proyeccion({
    saldos: saldosHoyPorMoneda(),
    desde: C.claveMes(C.hoyISO()),
    n,
    esperados: datos.esperados,
    esperadosMes: datos.esperadosMes,
    categorias: datos.categorias,
    base: datos.moneda,
    prevision: datos.prevision,
    movimientos: datos.movimientos,
    tasas: C.tasasDeTodo(datos.movimientos, datos.transferencias),
  });
}

/** La entrada a la Proyección desde el Resumen y el Historial, con aviso si algún mes acaba en negativo. */
function tarjetaIrAProyeccion() {
  const neg = calcularProyeccion(12).negativos[0];
  return `<div class="tarjeta"><button type="button" class="cat-edit" data-accion="ver-proyeccion">
      <span class="emoji" aria-hidden="true">🔭</span>
      <span class="texto">Proyección<br><span class="detalle ${neg ? 'gasto' : ''}">${neg
        ? `Ojo: en ${esc(C.nombreMes(neg).toLowerCase())} te quedarías en negativo`
        : 'Cómo irá tu dinero los próximos meses'}</span></span>
      <span class="flecha" aria-hidden="true">›</span>
    </button>
    <button type="button" class="cat-edit" data-accion="ver-presupuesto">
      <span class="emoji" aria-hidden="true">📊</span>
      <span class="texto">Presupuestos mes a mes<br><span class="detalle">Lo gastado por subcategoría y lo que presupuestas</span></span>
      <span class="flecha" aria-hidden="true">›</span>
    </button></div>`;
}

function pintarProyeccion() {
  const prev = datos.prevision || C.previsionInicial();
  const manual = prev.modo === 'manual';
  const r = calcularProyeccion(mesesProy);
  const hoy = C.claveMes(C.hoyISO());
  const cifra = (c, mon) => `${c < 0 ? '−' : ''}${entero(Math.abs(c), mon)}`;
  const saldos = saldosHoyPorMoneda();
  const hoyTxt = !Object.keys(saldos).length ? cifra(0, datos.moneda)
    : r.fuera ? cifra(r.meses[0].filas.USD.inicio, 'USD') : Object.entries(saldos).map(([mo, v]) => cifra(v, mo)).join(' + ');
  const hayPres = datos.categorias.some((c) => c.tipo === 'gasto' && !c.archivada && (c.presupuesto || c.presupuestoMes));
  const hayEsperado = (datos.esperados || []).some((e) => !e.hasta || e.hasta >= hoy);
  const enMon = (mo) => `${nombreCorto[mo] || mo} (${mo})`;
  const volver = vistaPrevia === 'historial' ? 'al Historial' : 'al Resumen';

  let html = `<button type="button" class="boton-linea" data-accion="proy-volver">‹ Volver ${volver}</button>
    <div class="tarjeta">
      <h2>Proyección</h2>
      <p class="explica">Cuánto tendrías al cerrar cada mes: empieza con lo que tienes hoy en tus cuentas, suma lo que esperas ingresar y resta lo que prevés gastar. ${r.fuera ? 'Todo va junto en dólares. ' : ''}Este mes solo cuenta lo que falta: lo esperado que aún no ha entrado y lo previsto que aún no has gastado.</p>
      <p class="subtitulo">Tienes hoy: <strong>${esc(hoyTxt)}</strong></p>
      <button type="button" class="boton-linea" data-accion="ver-presupuesto">Ver la tabla de presupuestos mes a mes ›</button>
      ${botonesFoto()}
    </div>
    <div class="tarjeta">
      <h2>De dónde sale el gasto</h2>
      <div class="segmentado" role="radiogroup" aria-label="De dónde sale el gasto">
        <label><input type="radio" name="proy-modo" value="presupuestos" ${manual ? '' : 'checked'}><span>Mis presupuestos</span></label>
        <label><input type="radio" name="proy-modo" value="manual" ${manual ? 'checked' : ''}><span>Lo pongo yo</span></label>
      </div>`;
  if (!manual) {
    html += `<p class="explica">Suma los presupuestos de tus categorías de cada mes (el de ese mes, si le pusiste uno distinto). Si una categoría y sus subcategorías tienen presupuesto, cuenta el de la de arriba, que ya incluye las de dentro. Van en ${esc(enMon(datos.moneda))}.</p>
      ${hayPres ? '' : '<p class="subtitulo gasto">Aún no tienes ningún presupuesto puesto.</p>'}
      <button type="button" class="boton-linea" data-vista="ajustes">${hayPres ? 'Cambiar mis presupuestos' : 'Poner presupuestos'} en Ajustes ›</button>`;
  } else {
    const mo = prev.moneda || datos.moneda;
    const n = Object.keys(prev.porMes || {}).length;
    const resumen = prev.habitual || n
      ? `${prev.habitual ? `${esc(entero(prev.habitual, mo))} al mes` : `En ${esc(enMon(mo))}`}${n ? ` · ${n} ${n === 1 ? 'mes distinto' : 'meses distintos'}` : ''}`
      : 'Aún no has puesto cuánto prevés gastar.';
    html += `<p class="explica">Lo que tú prevés gastar cada mes, todo junto.</p>
      <p class="subtitulo ${prev.habitual || n ? '' : 'gasto'}">${resumen}</p>
      <button type="button" class="boton" data-accion="poner-previsto">${prev.habitual || n ? 'Cambiar el gasto previsto' : 'Poner el gasto previsto'}</button>`;
  }
  if (!hayEsperado) {
    html += `<p class="explica">Tampoco hay ingresos esperados: ponlos en Ajustes, en «Ingreso esperado al mes».</p>
      <button type="button" class="boton-linea" data-accion="nuevo-esperado">+ Poner ingreso esperado</button>`;
  }
  html += `</div>
    <div class="tarjeta">
      <h2>Cuántos meses ver</h2>
      <div class="segmentado tres" role="radiogroup" aria-label="Cuántos meses ver">
        ${[6, 12, 24].map((n) => `<label><input type="radio" name="proy-meses" value="${n}" ${n === mesesProy ? 'checked' : ''}><span>${n} meses</span></label>`).join('')}
      </div>
    </div>`;
  if (r.negativos.length) {
    const lista = r.negativos.map((k) => C.nombreMes(k).toLowerCase());
    html += `<div class="tarjeta aviso-negativo"><h2>Ojo</h2>
      <p>Te quedarías en negativo en ${esc(lista.length > 3 ? `${lista.slice(0, 3).join(', ')} y ${lista.length - 3} meses más` : listaY(lista))}. Esos meses salen en rojo.</p></div>`;
  }
  const mesCorto = (k) => `${esc(C.nombreMes(k).slice(0, 3))} ${esc(k.slice(2, 4))}`;
  if (r.fuera?.length) html += `<p class="subtitulo">Sin contar ${esc(listaY(r.fuera))}: falta el tipo de cambio a dólar.</p>`;
  for (const mo of r.monedas) {
    const din = (c) => cifra(c, mo);
    html += `<div class="tarjeta"><h2>En ${esc(enMon(mo))}</h2>
      <table class="tabla-esperado tabla-proy">
        <thead><tr><th></th><th>Entra</th><th>Sale</th><th>Al cerrar</th></tr></thead><tbody>`;
    for (const f of r.meses) {
      const x = f.filas[mo];
      html += `<tr class="${x.cierre < 0 ? 'neg' : ''}"><td>${mesCorto(f.clave)}${f.enCurso ? '*' : ''}</td>
        <td>${x.entra ? `<span class="ingreso">+${esc(din(x.entra))}</span>` : '—'}</td>
        <td>${x.sale ? `<span class="gasto">−${esc(din(x.sale))}</span>` : '—'}</td>
        <td class="cierre">${esc(din(x.cierre))}</td></tr>`;
    }
    html += `</tbody></table>
      <p class="explica">Empiezas con ${esc(din(r.meses[0].filas[mo].inicio))}. * Este mes: solo lo que falta.${mo !== r.monedaGasto && !manual && r.monedas.length > 1 ? ' Los presupuestos van en la moneda principal, así que aquí no restan.' : ''}</p>
    </div>`;
  }
  $('#vista-proyeccion').innerHTML = html;
}

function abrirPrevisto() {
  const p = datos.prevision || C.previsionInicial();
  const moneda = p.moneda || datos.moneda;
  $('#prev-moneda').innerHTML = Object.keys(C.MONEDAS)
    .map((cod) => `<label><input type="radio" name="prev-moneda" value="${cod}" ${cod === moneda ? 'checked' : ''}><span>${cod}</span></label>`).join('');
  $('#prev-habitual').value = p.habitual ? C.importeEditable(p.habitual) : '';
  abrirRejilla('prev', p.porMes);
  $('#prev-error').hidden = true;
  $('#dlg-previsto').showModal();
}

function guardarPrevisto() {
  const err = $('#prev-error');
  const txt = $('#prev-habitual').value.trim();
  const habitual = txt ? C.parseImporteOCero(txt) : 0;
  if (habitual == null) { err.textContent = 'Lo habitual tiene que ser un importe, o déjalo vacío.'; err.hidden = false; return; }
  const r = leerRejilla('prev');
  if (r.error) { err.textContent = r.error; err.hidden = false; return; }
  const moneda = document.querySelector('#prev-moneda input:checked')?.value || datos.moneda;
  const antes = datos.prevision;
  datos.prevision = { modo: 'manual', moneda, habitual, porMes: C.ponerPresupuestoMes(r.porMes, habitual) || {} };
  if (!guardar()) { datos.prevision = antes; return; }
  $('#dlg-previsto').close();
  aviso('Gasto previsto guardado');
  pintar();
}

// ---------- Fotos de presupuestos y proyección (v0.55) ----------
// Juan (24/12/2026): guardar una «fotografía» de las dos tablas para ver cómo van fluctuando con el gasto real.

let fotoAbierta = null; // id de la foto que se está viendo; null = la lista y la comparación
let vistaFotos = 'presupuesto'; // a dónde se vuelve

const botonesFoto = () => `<button type="button" class="boton-linea" data-accion="foto-guardar">📸 Guardar foto de hoy</button>
  ${datos.fotos?.length ? `<button type="button" class="boton-linea" data-accion="ver-fotos">Ver mis fotos (${datos.fotos.length}) ›</button>` : ''}`;

/** Las dos tablas como están ahora, en cifras. */
function hacerFoto() {
  const m = modeloPresupuesto();
  const proy = calcularProyeccion(12);
  const filas = m.filas.map((f) => ({
    nombre: `${f.categoria.emoji ? `${f.categoria.emoji} ` : ''}${f.categoria.nombre}`,
    nivel: f.nivel,
    total: !f.editable && !f.sinSub,
    v: m.meses.map((k) => {
      if (k < m.actual || f.sinSub) return k <= m.actual ? f.real[k] || null : null;
      return (k === m.actual ? f.enCurso : f.presupuesto[k]) || null;
    }),
  }));
  return {
    id: C.nuevoId(),
    fecha: C.hoyISO(),
    año: m.desde,
    meses: m.meses,
    moneda: datos.moneda,
    filas,
    pie: m.pie.map((p) => ({ etiqueta: p.etiqueta, moneda: p.moneda, cierre: p.clase === 'cierre', v: p.v })),
    proy: { monedas: proy.monedas, meses: proy.meses.map((f) => ({ clave: f.clave, filas: f.filas })) },
  };
}

function guardarFoto() {
  const antes = datos.fotos || [];
  const foto = hacerFoto();
  const repetida = antes.some((f) => f.fecha === foto.fecha && f.año === foto.año);
  datos.fotos = C.ponerFoto(antes, foto);
  if (!guardar()) { datos.fotos = antes; return; }
  if (vista === 'presupuesto') repintarPresupuestoEnSitio(); else pintar();
  aviso(repetida ? 'Foto de hoy actualizada' : 'Foto guardada');
}

async function borrarFoto(id) {
  const ok = await confirmar({ titulo: '¿Borrar esta foto?', texto: 'No se puede deshacer.', si: 'Borrar' });
  if (!ok) return;
  datos.fotos = datos.fotos.filter((f) => f.id !== id);
  if (!guardar()) return;
  fotoAbierta = null;
  pintar();
}

const fechaFoto = (iso) => `${Number(iso.slice(8, 10))} ${C.nombreMes(iso.slice(0, 7)).slice(0, 3).toLowerCase()} ${iso.slice(2, 4)}`;
const mesFoto = (k) => `${C.nombreMes(k).slice(0, 3)} ${k.slice(2, 4)}`;
const cifraFoto = (c, mo) => (c == null ? '—' : `${c < 0 ? '−' : ''}${esc(entero(Math.abs(c), mo))}`);
const celdaFoto = (c, mo) => `<td class="${c < 0 ? 'gasto' : ''}">${cifraFoto(c, mo)}</td>`;

/** Una tabla de comparación: una fila por cosa, una columna por foto. */
function tablaComparar(titulo, explica, fotos, filas) {
  if (!filas.length) return '';
  return `<div class="tarjeta tabla-pres-caja"><h2 class="foto-titulo">${esc(titulo)}</h2><p class="explica foto-titulo">${esc(explica)}</p>
    <div class="tabla-ancha"><table class="tabla-esperado tabla-fotos"><thead><tr><th class="col-nombre"></th>${fotos.map((f) => `<th>${esc(f.rotulo)}</th>`).join('')}</tr></thead>
    <tbody>${filas.map((x) => `<tr class="${x.total ? 'cabecera-fila' : ''}"><td class="col-nombre">${x.nombre}</td>${x.celdas.join('')}</tr>`).join('')}</tbody></table></div></div>`;
}

function compararFotos() {
  const hoy = C.hoyISO();
  const actual = hacerFoto();
  // Las guardadas y, al final, cómo está ahora (del mismo año que se está viendo).
  const fotos = [...datos.fotos.filter((f) => f.año === actual.año).map((f) => ({ ...f, rotulo: fechaFoto(f.fecha) })),
    { ...actual, rotulo: 'Ahora', fecha: hoy }];
  const mo = actual.proy.monedas[0] || datos.moneda;
  const meses = [...new Set(fotos.flatMap((f) => f.proy.meses.map((m) => m.clave)))].sort();
  const cierreDe = (f, k) => f.proy.meses.find((m) => m.clave === k)?.filas[mo]?.cierre ?? null;
  const gastoDe = (f, k) => { const i = f.meses.indexOf(k); return i < 0 ? null : f.pie[0]?.v[i] ?? null; };
  const porMes = (claves, de, moneda) => claves.map((k) => ({ nombre: esc(mesFoto(k)), celdas: fotos.map((f) => celdaFoto(de(f, k), moneda)) }));
  const nombres = [];
  for (const f of fotos) for (const x of f.filas) if (!nombres.some((n) => n.nombre === x.nombre && n.nivel === x.nivel)) nombres.push(x);
  const porCategoria = nombres.map((n) => ({
    nombre: `${'<span class="sangria"></span>'.repeat(n.nivel)}${esc(n.nombre)}`,
    total: n.total,
    celdas: fotos.map((f) => { const x = f.filas.find((y) => y.nombre === n.nombre && y.nivel === n.nivel); return celdaFoto(x ? C.totalFoto(x.v) : null, f.moneda); }),
  }));
  return tablaComparar('Al cerrar cada mes', 'Con cuánto terminarías cada mes según cada foto.', fotos, porMes(meses, cierreDe, mo))
    + tablaComparar('Gasto de cada mes', 'Lo gastado en los meses que ya pasaron y lo previsto en los demás.', fotos, porMes(actual.meses, gastoDe, actual.moneda))
    + tablaComparar('Gasto del año por categoría', 'El total del año de cada categoría en cada foto.', fotos, porCategoria);
}

/** Una foto tal como se guardó: sus dos tablas, sin casillas. */
function pintarUnaFoto(f) {
  const mesDeFoto = f.fecha.slice(0, 7);
  const th = f.meses.map((k) => `<th class="${k < mesDeFoto ? 'pasado' : ''}">${esc(mesFoto(k))}</th>`).join('');
  const celdas = (v, mo) => v.map((c) => celdaFoto(c, mo)).join('');
  let html = `<div class="tarjeta tabla-pres-caja"><h2 class="foto-titulo">Presupuestos el ${esc(fechaFoto(f.fecha))}</h2>
    <div class="tabla-ancha"><table class="tabla-esperado tabla-fotos"><thead><tr><th class="col-nombre"></th>${th}</tr></thead><tbody>
    ${f.filas.map((x) => `<tr class="${x.total ? 'cabecera-fila' : ''}"><td class="col-nombre">${'<span class="sangria"></span>'.repeat(x.nivel)}${esc(x.nombre)}</td>${celdas(x.v, f.moneda)}</tr>`).join('')}
    </tbody><tfoot>${f.pie.map((p) => `<tr class="${p.cierre ? 'cierre' : ''}"><td class="col-nombre">${esc(p.etiqueta)}</td>${celdas(p.v, p.moneda)}</tr>`).join('')}</tfoot></table></div></div>`;
  for (const mo of f.proy.monedas) {
    html += `<div class="tarjeta"><h2>Proyección el ${esc(fechaFoto(f.fecha))}${f.proy.monedas.length > 1 ? ` (${esc(mo)})` : ''}</h2>
      <table class="tabla-esperado tabla-proy"><thead><tr><th></th><th>Entra</th><th>Sale</th><th>Al cerrar</th></tr></thead><tbody>
      ${f.proy.meses.map((m) => { const x = m.filas[mo] || {}; return `<tr class="${x.cierre < 0 ? 'neg' : ''}"><td>${esc(mesFoto(m.clave))}</td><td>${cifraFoto(x.entra, mo)}</td><td>${cifraFoto(x.sale, mo)}</td><td class="cierre">${cifraFoto(x.cierre, mo)}</td></tr>`; }).join('')}
      </tbody></table></div>`;
  }
  return `${html}<div class="tarjeta"><button type="button" class="boton peligro" data-accion="foto-borrar">Borrar esta foto</button></div>`;
}

function pintarFotos() {
  const fotos = datos.fotos || [];
  const abierta = fotos.find((f) => f.id === fotoAbierta);
  if (!abierta) fotoAbierta = null;
  let html = `<button type="button" class="boton-linea" data-accion="foto-volver">‹ Volver</button>`;
  if (abierta) html += pintarUnaFoto(abierta);
  else {
    html += `<div class="tarjeta"><h2>Mis fotos</h2>
      <p class="explica">Cada foto guarda cómo estaban ese día la tabla de presupuestos y la proyección. Toca una para verla entera.</p>
      ${[...fotos].reverse().map((f) => `<button type="button" class="cat-edit" data-accion="foto-abrir" data-id="${esc(f.id)}"><span class="emoji" aria-hidden="true">📸</span>
        <span class="texto">${esc(fechaFoto(f.fecha))}<br><span class="detalle">Año ${esc(C.nombreAño(f.año))}</span></span><span class="flecha" aria-hidden="true">›</span></button>`).join('')
        || '<p class="subtitulo">Aún no hay ninguna.</p>'}
    </div>`;
    if (fotos.length) html += compararFotos();
  }
  $('#vista-fotos').innerHTML = html;
}

// ---------- Presupuestos mes a mes (v0.43) ----------
// Una tabla: cada subcategoría con lo que se gastó cada mes, su promedio y, en los meses de hoy en adelante, una
// casilla para poner el presupuesto. Debajo, cómo se mueve el dinero mes a mes con lo que se va poniendo.

let añoPres = null; // primer mes del año que se ve en la tabla; null = el de hoy

function modeloPresupuesto() {
  const { movs, tasas } = enBase();
  const actual = C.claveMes(C.hoyISO());
  const desde = añoPres || añoDeHoy();
  const meses = C.mesesDelAño(desde);
  const filas = C.tablaPresupuesto(movs, datos.categorias, meses, actual);
  const r = C.resumenAño(movs, desde);
  const realDe = new Map(r.meses.map((f) => [f.clave, f]));
  // La proyección empieza este mes: solo hay "al cerrar" de los meses de hoy en adelante.
  const ultimo = meses[meses.length - 1];
  const proy = ultimo >= actual ? calcularProyeccion(Math.max(1, Math.min(60, C.mesesEntre(actual, ultimo).length))) : null;
  const celdas = new Map();
  const din = (c) => entero(c);
  filas.forEach((f, i) => {
    // Juan (22/12/2026): en cada categoría, el total del año y su promedio al mes según los presupuestos (v0.52).
    if (!f.editable) celdas.set(`a${i}`, celdaAño(f, { meses, actual }));
    for (const k of meses) {
      if (!f.editable && !f.sinSub && k >= actual) {
        const p = k === actual ? f.enCurso : f.presupuesto[k];
        celdas.set(`f${i}:${k}`, p ? `${f.manda[k] ? '<span title="Presupuesto propio de esta categoría">◆ </span>' : ''}${esc(din(p))}` : '—');
      }
    }
  });
  const pie = [];
  const filaPie = (etiqueta, numero, pinta, clase = '', moneda = datos.moneda) => {
    const v = meses.map(numero);
    pie.push({ etiqueta, clase, moneda, v });
    meses.forEach((k, i) => celdas.set(`p${pie.length - 1}:${k}`, v[i] == null ? '—' : pinta(v[i])));
  };
  filaPie('Gasto', (k) => (k < actual ? realDe.get(k)?.gastos || 0
    : k === actual ? C.gastoTotalDelMesEnCurso(datos.categorias, k, movs) : C.presupuestoTotalDelMes(datos.categorias, k)) || null,
  (v) => `<span class="gasto">−${esc(din(v))}</span>`);
  filaPie('Ingreso', (k) => (k < actual ? realDe.get(k)?.ingresos || 0
    : Math.max(realDe.get(k)?.ingresos || 0, C.esperadoDelMes(datos.esperados, k, datos.moneda, tasas, datos.esperadosMes).total)) || null,
  (v) => `<span class="ingreso">+${esc(din(v))}</span>`);
  const monedas = proy ? proy.monedas : [];
  const conSigno = (c, mo) => `${c < 0 ? '−' : ''}${esc(entero(Math.abs(c), mo))}`;
  const delProy = (k, mo, campo) => proy.meses.find((x) => x.clave === k)?.filas[mo][campo] ?? null;
  // Juan (21/12/2026): se ve de dónde parte: este mes, lo que tiene hoy; después, lo que quedó el mes anterior.
  for (const mo of monedas) {
    filaPie(monedas.length > 1 ? `Empieza con (${mo})` : 'Empieza con', (k) => delProy(k, mo, 'inicio'),
      (c) => `<span class="${c < 0 ? 'gasto' : ''}">${conSigno(c, mo)}</span>`, '', mo);
  }
  for (const mo of monedas) {
    filaPie(monedas.length > 1 ? `Al cerrar (${mo})` : 'Al cerrar', (k) => delProy(k, mo, 'cierre'),
      (c) => `<span class="${c < 0 ? 'gasto' : ''}"><strong>${conSigno(c, mo)}</strong></span>`, 'cierre', mo);
  }
  return { filas, meses, actual, celdas, pie, desde, proy };
}

// Juan (21/12/2026): se pueden ocultar las subcategorías y ver solo los totales por categoría (v0.49).
// Juan (22/12/2026): también una por una, con el › de cada categoría (v0.50).
const CLAVE_SOLO_CAT = 'finanzas-pres-solo-categorias'; // v0.49: todas ocultas
const CLAVE_PLEGADAS = 'finanzas-pres-plegadas';
let presPlegadas = null; // ids con las subcategorías ocultas; null = aún sin leer

/** Las filas que tienen algo debajo (las que se pueden plegar). */
const idsConHijas = (filas) => filas.filter((f, i) => filas[i + 1]?.nivel > f.nivel).map((f) => f.categoria.id);

function plegadasPres(filas) {
  if (!presPlegadas) {
    try {
      const guardado = JSON.parse(localStorage.getItem(CLAVE_PLEGADAS) || 'null');
      presPlegadas = new Set(Array.isArray(guardado) ? guardado : localStorage.getItem(CLAVE_SOLO_CAT) === '1' ? idsConHijas(filas) : []);
    } catch (e) { presPlegadas = new Set(); }
  }
  return presPlegadas;
}

function guardarPlegadasPres() {
  try { localStorage.setItem(CLAVE_PLEGADAS, JSON.stringify([...presPlegadas])); } catch (e) { /* solo se recuerda mientras está abierta */ }
}

/** Repinta la tabla sin que se mueva de donde se estaba mirando. */
function repintarPresupuestoEnSitio() {
  const antes = document.querySelector('#vista-presupuesto .tabla-ancha');
  const x = antes?.scrollLeft || 0;
  const y = antes?.scrollTop || 0;
  pintarPresupuesto();
  const despues = document.querySelector('#vista-presupuesto .tabla-ancha');
  if (despues) { despues.scrollLeft = x; despues.scrollTop = y; }
}

function pintarPresupuesto() {
  const m = modeloPresupuesto();
  const din = (c) => entero(c);
  const mesCorto = (k) => `${esc(C.nombreMes(k).slice(0, 3))} ${esc(k.slice(2, 4))}`;
  const cerrados = m.meses.filter((k) => k < m.actual).length;
  const manual = datos.prevision && datos.prevision.modo === 'manual';
  const plegadas = plegadasPres(m.filas);
  const conHijas = new Set(idsConHijas(m.filas));
  const todasPlegadas = conHijas.size > 0 && [...conHijas].every((id) => plegadas.has(id));
  let html = `<button type="button" class="boton-linea" data-accion="pres-volver">‹ Volver</button>
    <div class="tarjeta">
      <h2>Presupuestos mes a mes</h2>
      <p class="explica">Cada fila es una subcategoría. Los meses que ya pasaron enseñan lo que gastaste; de este mes en adelante escribe en la casilla lo que quieres gastar. «Prom.» es el promedio de lo gastado en ${cerrados ? `los ${plural(cerrados, 'mes cerrado', 'meses cerrados')} de este año` : 'los meses cerrados (aún no hay ninguno en este año)'}: tócalo para copiarlo a los meses que quedan. Toca el › de una categoría para ocultar o ver sus subcategorías. Abajo ves cómo se mueve tu dinero. Todo va en ${esc(nombreCorto[datos.moneda] || datos.moneda)}.</p>
      <div class="rejilla-cab">
        <button type="button" class="icono" data-accion="pres-año" data-n="-1" aria-label="Año anterior">‹</button>
        <span class="rejilla-año">${esc(C.nombreAño(m.desde))}</span>
        <button type="button" class="icono" data-accion="pres-año" data-n="1" aria-label="Año siguiente">›</button>
      </div>
      <button type="button" class="boton-linea" data-accion="pres-subs">${todasPlegadas ? 'Mostrar subcategorías' : 'Ocultar subcategorías'}</button>
      ${botonesFoto()}
    </div>`;
  if (manual) {
    html += `<div class="tarjeta"><p class="explica">Ahora la Proyección usa el gasto que pusiste tú a mano, no estos presupuestos, así que «Al cerrar» no los sigue.</p>
      <button type="button" class="boton-linea" data-accion="pres-usar">Usar estos presupuestos en la Proyección</button></div>`;
  }
  html += `<div class="tarjeta tabla-pres-caja"><div class="tabla-ancha"><table class="tabla-esperado tabla-pres">
    <thead><tr><th class="col-nombre"></th><th class="col-prom">Prom.</th><th>Año</th>${m.meses.map((k) => `<th class="${k < m.actual ? 'pasado' : ''}">${mesCorto(k)}</th>`).join('')}</tr></thead><tbody>`;
  let nivelPlegado = Infinity; // por debajo de este nivel no se pinta
  m.filas.forEach((f, i) => {
    if (f.nivel > nivelPlegado) return;
    const c = f.categoria;
    const plegada = conHijas.has(c.id) && plegadas.has(c.id);
    nivelPlegado = plegada ? f.nivel : Infinity;
    const flecha = conHijas.has(c.id)
      ? `<button type="button" class="plegar${plegada ? '' : ' abierta'}" data-accion="pres-plegar" data-cat="${esc(c.id)}" aria-expanded="${!plegada}" aria-label="Subcategorías de ${esc(c.nombre)}">›</button>`
      : '';
    const nombre = `${'<span class="sangria"></span>'.repeat(f.nivel)}${flecha}${c.emoji ? `${esc(c.emoji)} ` : ''}${esc(c.nombre)}`;
    html += `<tr class="${f.editable ? '' : 'cabecera-fila'}"><td class="col-nombre">${nombre}</td>
      <td class="col-prom">${f.promedio ? (f.editable ? `<button type="button" class="prom" data-accion="pres-prom" data-cat="${esc(c.id)}">${esc(din(f.promedio))}</button>` : esc(din(f.promedio))) : '—'}</td>`;
    html += f.editable && m.meses.some((k) => k >= m.actual)
      ? `<td class="entrada"><input class="pres-anual" inputmode="decimal" autocomplete="off" placeholder="—" aria-label="Presupuesto del año" data-cat="${esc(c.id)}" value="${esc(textoAnual(f, m))}"></td>`
      : f.editable ? '<td>—</td>' : `<td data-k="a${i}">${m.celdas.get(`a${i}`)}</td>`;
    for (const k of m.meses) {
      if (k < m.actual) { html += `<td class="pasado">${f.real[k] ? esc(din(f.real[k])) : '—'}</td>`; continue; }
      if (f.editable) {
        const p = C.presupuestoDelMes(c, k);
        html += `<td class="entrada">${k === m.actual && f.real[k] ? `<span class="gastado-mes">gastado ${esc(din(f.real[k]))}</span>` : ''}<input class="pres-in" inputmode="decimal" autocomplete="off" placeholder="—" data-cat="${esc(c.id)}" data-mes="${k}" value="${p ? esc(enteroEditable(p)) : ''}"></td>`;
      } else html += `<td data-k="f${i}:${k}">${m.celdas.get(`f${i}:${k}`) || '—'}</td>`;
    }
    html += '</tr>';
  });
  html += `</tbody><tfoot>`;
  m.pie.forEach((p, i) => {
    html += `<tr class="${p.clase}"><td class="col-nombre">${esc(p.etiqueta)}</td><td class="col-prom"></td><td></td>${m.meses.map((k) => `<td data-k="p${i}:${k}">${m.celdas.get(`p${i}:${k}`)}</td>`).join('')}</tr>`;
  });
  html += `</tfoot></table></div>
    <p class="explica">En cada categoría, «Año» enseña el total del año y debajo el promedio al mes (lo gastado más lo presupuestado). En una subcategoría puedes escribir ahí el presupuesto de todo el año: se quita lo ya gastado en los meses cerrados y el resto se reparte entre los que quedan. «Empieza con» es, este mes, lo que tienes hoy. Este mes, «Gasto» es lo ya gastado más lo que falta del presupuesto y «Al cerrar» solo cuenta lo que aún falta por gastar y por entrar. ◆ = la categoría tiene su propio presupuesto, que manda sobre el de sus subcategorías. ${m.proy?.fuera ? '«Al cerrar» va todo junto en dólares.' : ''}${m.proy?.fuera?.length ? ` Sin contar ${esc(listaY(m.proy.fuera))}: falta el tipo de cambio.` : ''}</p></div>`;
  $('#vista-presupuesto').innerHTML = html;
}

/** Tras escribir en una casilla: se rehacen solo las cifras que dependen de ella, sin tocar las casillas. */
function actualizarTablaPresupuesto() {
  const m = modeloPresupuesto();
  for (const inp of document.querySelectorAll('#vista-presupuesto .pres-anual')) {
    if (inp === document.activeElement) continue;
    const f = m.filas.find((x) => x.editable && x.categoria.id === inp.dataset.cat);
    if (f) inp.value = textoAnual(f, m);
  }
  for (const td of document.querySelectorAll('#vista-presupuesto [data-k]')) td.innerHTML = m.celdas.get(td.dataset.k) || '—';
}

// Columna «Año» (v0.47): lo gastado en los meses cerrados más lo presupuestado en los que quedan.
function textoAnual(f, m) {
  let total = 0;
  let hay = false;
  for (const k of m.meses) {
    if (k < m.actual) { total += f.real[k] || 0; continue; }
    const p = C.presupuestoDelMes(f.categoria, k);
    if (p) { total += p; hay = true; }
  }
  return hay ? enteroEditable(total) : '';
}

// El total del año de una categoría con subcategorías y, debajo, su promedio al mes (lo gastado más lo presupuestado).
function celdaAño(f, m) {
  const de = (k) => (k < m.actual ? f.real[k] : k === m.actual ? f.enCurso : f.presupuesto[k]) || 0;
  if (!m.meses.some((k) => k >= m.actual && de(k))) return '—';
  const total = m.meses.reduce((t, k) => t + de(k), 0);
  return `<strong>${esc(entero(total))}</strong><span class="prom-año">${esc(entero(Math.round(total / m.meses.length)))} al mes</span>`;
}

/** Escrito el presupuesto del año: se reparte entre los meses que quedan. */
function ponerAnual(inp) {
  const c = datos.categorias.find((x) => x.id === inp.dataset.cat);
  if (!c) return;
  const txt = inp.value.trim();
  const v = txt ? C.parseImporteOCero(txt) : null;
  inp.classList.toggle('mal', txt !== '' && v == null);
  if (txt !== '' && v == null) return;
  const m = modeloPresupuesto();
  const f = m.filas.find((x) => x.editable && x.categoria.id === c.id);
  if (!f) return;
  const quedan = m.meses.filter((k) => k >= m.actual);
  const gastado = m.meses.filter((k) => k < m.actual).reduce((t, k) => t + (f.real[k] || 0), 0);
  const partes = v == null ? quedan.map(() => null) : C.repartirAnual(v, gastado, quedan.length);
  quedan.forEach((k, i) => C.ponerPresupuestoDeMes(c, k, partes[i]));
  if (!guardar()) return;
  for (const casilla of document.querySelectorAll('#vista-presupuesto .pres-in')) {
    if (casilla.dataset.cat !== c.id) continue;
    const p = C.presupuestoDelMes(c, casilla.dataset.mes);
    casilla.value = p ? enteroEditable(p) : '';
    casilla.classList.remove('mal');
  }
  actualizarTablaPresupuesto();
  if (v != null && v < gastado) aviso(`En «${c.nombre}» ya llevas gastado más que eso este año`);
}

function alEscribirPresupuesto(inp) {
  const c = datos.categorias.find((x) => x.id === inp.dataset.cat);
  if (!c) return false;
  const txt = inp.value.trim();
  const v = txt ? C.parseImporteOCero(txt) : null;
  inp.classList.toggle('mal', txt !== '' && v == null);
  if (txt !== '' && v == null) return false;
  C.ponerPresupuestoDeMes(c, inp.dataset.mes, v);
  return true;
}

function copiarPromedio(id) {
  const m = modeloPresupuesto();
  const f = m.filas.find((x) => x.categoria.id === id && x.editable);
  const c = datos.categorias.find((x) => x.id === id);
  if (!f || !c || !f.promedio) return;
  for (const k of m.meses) if (k >= m.actual) C.ponerPresupuestoDeMes(c, k, f.promedio);
  if (!guardar()) return;
  const y = window.scrollY;
  pintarPresupuesto();
  window.scrollTo(0, y);
  aviso(`Puesto el promedio en «${c.nombre}» de este mes en adelante`);
}

document.addEventListener('input', (e) => {
  const inp = e.target.closest && e.target.closest('.pres-in');
  if (inp && alEscribirPresupuesto(inp)) actualizarTablaPresupuesto();
});
document.addEventListener('change', (e) => {
  const inp = e.target.closest && e.target.closest('.pres-in');
  if (inp) guardar();
  const anual = e.target.closest && e.target.closest('.pres-anual');
  if (anual) ponerAnual(anual);
});

// ---------- Ingreso esperado ----------

function abrirEsperado(grupo = null) {
  editandoEsperado = grupo;
  const hoy = C.claveMes(C.hoyISO());
  const e = grupo ? C.lineasEsperadas(datos.esperados, hoy).find((x) => x.grupo === grupo) : null;
  $('#dlg-esperado-titulo').textContent = e ? 'Cambiar ingreso esperado' : 'Nuevo ingreso esperado';
  $('#esp-nombre').value = e ? e.nombre : '';
  $('#esp-importe').value = e && e.importe ? C.importeEditable(e.importe) : '';
  $('#esp-pegar-bloque').hidden = true;
  $('#esp-pegar-texto').value = '';
  const catSel = e ? e.categoria : null;
  $('#esp-categoria').innerHTML = '<option value="">Ninguna (solo cuenta en el total)</option>'
    + C.ordenArbol(datos.categorias, 'ingreso').filter(({ categoria: c }) => !c.archivada || c.id === catSel).map(({ categoria: c }) => `<option value="${esc(c.id)}" ${c.id === catSel ? 'selected' : ''}>${esc(C.textoRuta(datos.categorias, c.id))}</option>`).join('');
  const moneda = e ? e.moneda : datos.moneda;
  $('#esp-moneda').innerHTML = Object.keys(C.MONEDAS)
    .map((cod) => `<label><input type="radio" name="esp-moneda" value="${cod}" ${cod === moneda ? 'checked' : ''}><span>${cod}</span></label>`).join('');
  // Desde dos años atrás (para compararlo con lo ya apuntado) hasta un año adelante. Nuevo: desde que empezó
  // este año (septiembre), para ver ya cómo va.
  const desde = e ? (e.desde > hoy ? e.desde : hoy) : añoDeHoy();
  const opciones = [];
  for (let i = -24; i <= 12; i++) opciones.push(C.moverMes(hoy, i));
  if (!opciones.includes(desde)) opciones.push(desde);
  opciones.sort();
  $('#esp-desde').innerHTML = opciones.map((k) => `<option value="${k}" ${k === desde ? 'selected' : ''}>${esc(C.nombreMes(k))}</option>`).join('');
  $('#esp-desde-etiqueta').textContent = e ? 'El cambio vale desde' : 'Lo esperas desde';
  $('#esp-explica').textContent = e
    ? 'Los meses de antes se quedan con lo que tenían.'
    : 'Si eliges un mes pasado, verás también cómo te fue esos meses.';
  pintarMesesEsperado(grupo);
  $('#esp-borrar').hidden = !e;
  $('#esp-error').hidden = true;
  $('#dlg-esperado').showModal();
  if (!e) setTimeout(() => $('#esp-nombre').focus(), 50);
}

/** Un campo por mes del año que se ve en el Historial, con el importe propio de ese mes si lo tiene. */
function pintarMesesEsperado(grupo) {
  $('#esp-meses-titulo').textContent = `Mes a mes (${C.nombreAño(año)})`;
  const propios = new Map((datos.esperadosMes || []).filter((a) => a.grupo === grupo).map((a) => [a.mes, a.importe]));
  $('#esp-meses').innerHTML = C.mesesDelAño(año).map((k) => `
    <label class="campo esp-mes">
      <span>${esc(C.nombreMes(k))}</span>
      <input data-mes="${k}" inputmode="decimal" autocomplete="off" placeholder="Lo habitual" value="${propios.has(k) ? esc(propios.get(k) ? C.importeEditable(propios.get(k)) : '0') : ''}">
    </label>`).join('');
}

/** Rellena los campos de cada mes con una lista pegada ("septiembre 2026  $1,308"). */
function rellenarMesesEsperado() {
  const err = $('#esp-error');
  const { porMes, noLeidas } = C.leerListaMeses($('#esp-pegar-texto').value, Number(año.slice(0, 4)));
  let puestos = 0;
  for (const inp of document.querySelectorAll('#esp-meses input')) {
    if (!(inp.dataset.mes in porMes)) continue;
    const v = porMes[inp.dataset.mes];
    inp.value = v ? C.importeEditable(v) : '0';
    puestos++;
  }
  const fuera = Object.keys(porMes).length - puestos;
  if (!puestos) {
    err.textContent = Object.keys(porMes).length
      ? `Esos meses no son de ${C.nombreAño(año)}. Cambia de año con las flechas del Historial y vuelve aquí.`
      : 'No he entendido la lista. Pon una línea por mes, por ejemplo: septiembre 2026 $1,000';
    err.hidden = false;
    return;
  }
  err.hidden = true;
  $('#esp-pegar-bloque').hidden = true;
  const notas = [];
  if (fuera) notas.push(`${fuera} de otro año no se pusieron`);
  if (noLeidas.length) notas.push(`${noLeidas.length} línea${noLeidas.length === 1 ? '' : 's'} sin entender`);
  aviso(`Rellenados ${puestos} meses${notas.length ? ` (${notas.join(', ')})` : ''}. Revisa y dale a Guardar`);
}

function guardarEsperado() {
  const err = $('#esp-error');
  const nombre = $('#esp-nombre').value.trim().slice(0, 40);
  if (!nombre) { err.textContent = 'Ponle un nombre, por ejemplo Sueldo.'; err.hidden = false; return; }
  const txtHabitual = $('#esp-importe').value.trim();
  const importe = txtHabitual ? C.parseImporteOCero(txtHabitual) : 0;
  if (importe == null) { err.textContent = 'Lo habitual tiene que ser un importe, o déjalo vacío.'; err.hidden = false; return; }
  const moneda = document.querySelector('#esp-moneda input:checked')?.value || datos.moneda;
  const porMes = {};
  for (const inp of document.querySelectorAll('#esp-meses input')) {
    const txt = inp.value.trim();
    const v = txt ? C.parseImporteOCero(txt) : null;
    if (txt && v == null) { err.textContent = `En ${C.nombreMes(inp.dataset.mes).toLowerCase()} pon un importe, o déjalo vacío.`; err.hidden = false; return; }
    porMes[inp.dataset.mes] = v;
  }
  if (!importe && !Object.values(porMes).some((v) => v != null)) {
    err.textContent = 'Pon lo habitual al mes o la cantidad de cada mes.'; err.hidden = false; return;
  }
  const categoria = $('#esp-categoria').value || null;
  datos.esperados = C.ponerEsperado(datos.esperados, editandoEsperado, { nombre, importe, moneda, categoria }, $('#esp-desde').value);
  const grupo = editandoEsperado || datos.esperados[datos.esperados.length - 1].grupo;
  datos.esperadosMes = C.ponerEsperadosMes(datos.esperadosMes, grupo, porMes, importe, moneda);
  if (!guardar()) return;
  $('#dlg-esperado').close();
  aviso('Ingreso esperado guardado');
  pintar();
}

async function borrarEsperado() {
  const grupo = editandoEsperado;
  const hoy = C.claveMes(C.hoyISO());
  const e = C.lineasEsperadas(datos.esperados, hoy).find((x) => x.grupo === grupo);
  $('#dlg-esperado').close();
  const ok = await confirmar({
    titulo: `¿Dejar de esperar «${e ? e.nombre : ''}»?`,
    texto: 'Deja de contar desde este mes. En los meses de antes se sigue viendo lo que esperabas.',
    si: 'Sí, ya no lo espero',
  });
  if (!ok) { abrirEsperado(grupo); return; }
  datos.esperados = C.quitarEsperado(datos.esperados, grupo, hoy);
  guardar();
  aviso('Hecho');
  pintar();
}

// ---------- Calendario ----------

const PRIMER_DIA = 0; // la semana empieza en domingo
const conMayuscula = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const emojiEvento = (e) => (C.TIPOS_EVENTO[e.tipo] || C.TIPOS_EVENTO.evento).emoji;

/** Una fecha del calendario en una lista: icono, título, detalle y, a la derecha, cuándo. */
function filaEvento({ evento: e, fecha }, derecha, conFecha = true) {
  const detalle = [conFecha ? C.fechaCorta(fecha) : '', e.anual ? 'Cada año' : '', e.nota].filter(Boolean).join(' · ');
  return `
    <button type="button" class="cat-edit evento" data-accion="editar-evento" data-id="${esc(e.id)}">
      <span class="emoji" aria-hidden="true">${esc(emojiEvento(e))}</span>
      <span class="texto">${esc(e.titulo)}${detalle ? `<br><span class="detalle">${esc(detalle)}</span>` : ''}</span>
      <span class="cuando">${esc(derecha || '')}</span>
    </button>`;
}

function pintarCalendario() {
  const hoy = C.hoyISO();
  if (diaSel && C.claveMes(diaSel) !== mes) diaSel = null;
  if (!diaSel && C.claveMes(hoy) === mes) diaSel = hoy;
  const delMes = C.eventosDelMes(datos.eventos, mes);
  const porDia = new Map();
  for (const x of delMes) {
    if (!porDia.has(x.fecha)) porDia.set(x.fecha, []);
    porDia.get(x.fecha).push(x);
  }
  const nombreMesMin = C.nombreMes(mes).slice(0, -5).toLowerCase();

  const cabecera = Array.from({ length: 7 }, (_, i) => `<span class="cal-sem" aria-hidden="true">${C.DIAS_CORTOS[(PRIMER_DIA + i) % 7]}</span>`).join('');
  const celdas = C.celdasMes(mes, PRIMER_DIA).map((f) => {
    if (!f) return '<span class="cal-hueco"></span>';
    const evs = porDia.get(f) || [];
    const n = Number(f.slice(8));
    const etiqueta = `${n} de ${nombreMesMin}${f === hoy ? ', hoy' : ''}${evs.length ? `: ${evs.map((x) => x.evento.titulo).join(', ')}` : ''}`;
    return `<button type="button" class="cal-dia${f === hoy ? ' hoy' : ''}" data-accion="cal-dia" data-fecha="${f}"
        aria-pressed="${f === diaSel}" aria-label="${esc(etiqueta)}">
        <span class="cal-num">${n}</span>
        <span class="cal-puntos">${evs.slice(0, 3).map((x) => `<i class="punto ${esc(x.evento.tipo)}"></i>`).join('')}</span>
      </button>`;
  }).join('');
  let html = `<div class="tarjeta calendario"><div class="cal-rejilla">${cabecera}${celdas}</div>
    <div class="leyenda cal-leyenda">${Object.entries(C.TIPOS_EVENTO).map(([k, t]) => `<span><i class="punto ${k}"></i>${esc(t.nombre)}</span>`).join('')}</div></div>`;

  if (diaSel) {
    const evs = porDia.get(diaSel) || [];
    html += `<div class="tarjeta">
      <h2>${esc(conMayuscula(C.fechaLarga(diaSel)))}${diaSel === hoy ? ' (hoy)' : ''}</h2>
      ${evs.length ? evs.map((x) => filaEvento(x, '', false)).join('') : '<p class="subtitulo">Nada apuntado este día.</p>'}
      <button type="button" class="boton-linea" data-accion="nuevo-evento" data-fecha="${diaSel}">+ Apuntar algo este día</button>
    </div>`;
  }

  if (!datos.eventos.length) {
    html += `<div class="tarjeta vacio"><span class="grande" aria-hidden="true">🎂</span>
      Apunta aquí cumpleaños, eventos y fechas importantes.<br>Toca un día o dale al <strong>+</strong>.</div>`;
    $('#vista-calendario').innerHTML = html;
    return;
  }
  html += `<div class="tarjeta"><h2>En ${esc(nombreMesMin)}</h2>
    ${delMes.length ? delMes.map((x) => filaEvento(x, '')).join('') : `<p class="subtitulo">Nada apuntado en ${esc(nombreMesMin)}.</p>`}
  </div>`;
  const prox = C.proximosEventos(datos.eventos, hoy);
  html += `<div class="tarjeta"><h2>Lo que viene</h2>
    ${prox.length ? prox.map((x) => filaEvento(x, C.textoFaltan(x.faltan))).join('') : '<p class="subtitulo">Nada en los próximos doce meses.</p>'}
  </div>`;
  $('#vista-calendario').innerHTML = html;
}

function tipoEvento() {
  return document.querySelector('#form-evento input[name="ev-tipo"]:checked')?.value || 'evento';
}

/** La etiqueta y el ejemplo del título cambian según lo que se apunta; un cumpleaños se repite cada año. */
function ajustarFormEvento() {
  const t = tipoEvento();
  $('#ev-titulo-etiqueta').textContent = t === 'cumple' ? 'De quién es' : 'Qué es';
  $('#ev-titulo').placeholder = t === 'cumple' ? 'Por ejemplo, Abuela Rosa'
    : t === 'importante' ? 'Por ejemplo, Aniversario de boda' : 'Por ejemplo, Reunión del colegio';
  if (!anualTocado) $('#ev-anual').checked = t === 'cumple';
}

/** Para una fecha nueva: el día tocado; si no, hoy si se ve este mes; si no, el día 1 del mes que se ve. */
function fechaPorDefecto() {
  if (diaSel && C.claveMes(diaSel) === mes) return diaSel;
  const hoy = C.hoyISO();
  return C.claveMes(hoy) === mes ? hoy : `${mes}-01`;
}

/** Abre la hoja para apuntar una fecha nueva (en `fecha`, si se da) o cambiar la que tiene ese id. */
function abrirEvento(id = null, fecha = null) {
  const e = id ? datos.eventos.find((x) => x.id === id) : null;
  editandoEvento = e ? e.id : null;
  $('#dlg-evento-titulo').textContent = e ? 'Cambiar fecha' : 'Nueva fecha';
  const tipo = e ? e.tipo : ultimoTipoEvento;
  for (const r of document.querySelectorAll('#form-evento input[name="ev-tipo"]')) r.checked = r.value === tipo;
  $('#ev-titulo').value = e ? e.titulo : '';
  $('#ev-fecha').value = e ? e.fecha : (fecha || fechaPorDefecto());
  $('#ev-nota').value = e ? e.nota : '';
  anualTocado = !!e;
  $('#ev-anual').checked = e ? e.anual : false;
  ajustarFormEvento();
  $('#ev-error').hidden = true;
  $('#ev-borrar').hidden = !e;
  $('#dlg-evento').showModal();
  if (!e) $('#ev-titulo').focus();
}

function guardarEvento() {
  const titulo = $('#ev-titulo').value.trim();
  const fecha = $('#ev-fecha').value;
  const tipo = tipoEvento();
  const err = $('#ev-error');
  if (!titulo) {
    err.textContent = tipo === 'cumple' ? 'Escribe de quién es el cumpleaños.' : 'Escribe qué es.';
    err.hidden = false;
    $('#ev-titulo').focus();
    return;
  }
  if (!C.esFechaISO(fecha)) { err.textContent = 'Elige la fecha.'; err.hidden = false; return; }
  const ev = {
    id: editandoEvento || C.nuevoId(),
    titulo: titulo.slice(0, 80),
    fecha,
    tipo,
    anual: $('#ev-anual').checked,
    nota: $('#ev-nota').value.trim().slice(0, 200),
  };
  const antes = datos.eventos;
  datos.eventos = editandoEvento ? antes.map((x) => (x.id === editandoEvento ? ev : x)) : [...antes, ev];
  if (!guardar()) { datos.eventos = antes; return; }
  ultimoTipoEvento = tipo;
  const cambiado = !!editandoEvento;
  $('#dlg-evento').close();
  // Se va al mes en que cae (en el año que se está viendo, si se repite) para verlo.
  const cae = C.fechaEnAño(ev, Number(mes.slice(0, 4))) || ev.fecha;
  mes = C.claveMes(cae);
  diaSel = cae;
  aviso(cambiado ? 'Cambiado' : 'Apuntado en el calendario');
  pintar();
}

async function borrarEvento() {
  const e = datos.eventos.find((x) => x.id === editandoEvento);
  if (!e) return;
  $('#dlg-evento').close();
  const ok = await confirmar({ titulo: `¿Borrar «${e.titulo}»?`, texto: 'Se quita del calendario.', si: 'Borrar' });
  if (!ok) return;
  datos.eventos = datos.eventos.filter((x) => x.id !== e.id);
  guardar();
  aviso('Borrado del calendario');
  pintar();
}

// ---------- Lista de compra ----------

function pintarCompra() {
  const { pendientes, comprados } = C.ordenCompra(datos.compra);
  const fila = (x) => `
    <li class="articulo${x.hecho ? ' hecho' : ''}">
      <button type="button" class="art-marcar" data-accion="compra-marcar" data-id="${esc(x.id)}" role="checkbox" aria-checked="${x.hecho}">
        <span class="caja" aria-hidden="true">${x.hecho ? '✓' : ''}</span>
        <span class="art-texto">${esc(x.texto)}</span>
      </button>
      <button type="button" class="icono art-borrar" data-accion="compra-borrar" data-id="${esc(x.id)}" aria-label="${esc(`Quitar ${x.texto}`)}">✕</button>
    </li>`;
  let html = '';
  if (!pendientes.length && !comprados.length) {
    html = `<div class="tarjeta vacio"><span class="grande" aria-hidden="true">🛒</span>
      La lista está vacía.<br>Escribe arriba lo que haga falta y dale a <strong>Añadir</strong>.</div>`;
  } else {
    html += `<div class="tarjeta"><h2>Por comprar (${pendientes.length})</h2>
      ${pendientes.length
    ? `<p class="explica">Toca lo que ya tengas para tacharlo.</p>${C.agruparPorCategoria(pendientes).map((g) => `${g.categoria ? `<h3 class="compra-cat">${esc(g.categoria)}</h3>` : ''}<ul class="compra-lista">${g.items.map(fila).join('')}</ul>`).join('')}`
    : '<p class="subtitulo">No falta nada.</p>'}
    </div>`;
    if (comprados.length) {
      html += `<div class="tarjeta"><h2>Ya comprado (${comprados.length})</h2>
        <ul class="compra-lista">${comprados.map(fila).join('')}</ul>
        <button type="button" class="boton-linea" data-accion="compra-limpiar">Quitar lo comprado de la lista</button>
      </div>`;
    }
  }
  $('#compra-lista').innerHTML = html;
  pintarGuardados();
}

function añadirCompra() {
  const campo = $('#compra-texto');
  const r = C.añadirArticulo(datos.compra, campo.value);
  if (r.estado === 'vacio') { campo.focus(); return; }
  if (r.estado === 'repetido') { aviso('Ya está en la lista'); campo.select(); return; }
  const antes = datos.compra;
  datos.compra = r.lista;
  if (!guardar()) { datos.compra = antes; return; }
  campo.value = '';
  campo.focus(); // para seguir apuntando sin volver a tocar el campo
  if (r.estado === 'otra-vez') aviso('Estaba comprado: vuelve a la lista');
  pintarCompra();
}

function pintarGuardados() {
  const enLista = new Set(C.ordenCompra(datos.compra).pendientes.map((x) => C.nombreComparable(x.texto)));
  const chip = (x) => {
    const esta = enLista.has(C.nombreComparable(x.texto));
    return editandoGuardados
      ? `<button type="button" class="chip-art quitar" data-accion="guardado-borrar" data-id="${esc(x.id)}" aria-label="${esc(`Quitar ${x.texto} de mis artículos`)}">${esc(x.texto)} ✕</button>`
      : `<button type="button" class="chip-art${esta ? ' puesto' : ''}" data-accion="guardado-usar" data-id="${esc(x.id)}" aria-pressed="${esta}">${esta ? '✓ ' : '+ '}${esc(x.texto)}</button>`;
  };
  const grupos = C.agruparPorCategoria(datos.catalogo);
  const cats = [...new Set(datos.catalogo.map((x) => x.categoria).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es'));
  let html = '<div class="tarjeta"><h2>Mis artículos</h2>';
  html += datos.catalogo.length
    ? `<p class="explica">${editandoGuardados ? 'Toca uno para quitarlo de tus artículos.' : 'Toca uno para ponerlo en la lista de hoy.'}</p>`
      + grupos.map((g) => `${g.categoria ? `<h3 class="compra-cat">${esc(g.categoria)}</h3>` : ''}<div class="chips-art">${g.items.map(chip).join('')}</div>`).join('')
    : '<p class="explica">Guarda aquí lo que compras a menudo, con su categoría (por ejemplo Carnes: pechuga de pollo), y luego solo lo tocas para ponerlo en la lista.</p>';
  if (datos.catalogo.length) {
    html += `<button type="button" class="boton-linea" data-accion="guardado-editar">${editandoGuardados ? 'Listo' : 'Quitar artículos guardados'}</button>`;
  }
  if (!editandoGuardados) {
    html += `<form id="form-guardado" class="guardado-form" autocomplete="off" novalidate>
      <input id="guardado-texto" maxlength="80" placeholder="Artículo (jamón)" aria-label="Artículo a guardar">
      <input id="guardado-cat" maxlength="30" list="guardado-cats" placeholder="Categoría (embutidos)" aria-label="Categoría">
      <datalist id="guardado-cats">${cats.map((c) => `<option value="${esc(c)}">`).join('')}</datalist>
      <button type="submit" class="boton">Guardar artículo</button>
    </form>`;
  }
  $('#compra-guardados').innerHTML = `${html}</div>`;
}

function guardarArticuloNuevo() {
  const campo = $('#guardado-texto');
  const cat = $('#guardado-cat');
  const r = C.guardarArticulo(datos.catalogo, campo.value, cat.value);
  if (r.estado === 'vacio') { campo.focus(); return; }
  if (r.estado === 'repetido') { aviso('Ya lo tenías guardado'); campo.select(); return; }
  const antes = datos.catalogo;
  datos.catalogo = r.catalogo;
  if (!guardar()) { datos.catalogo = antes; return; }
  const catPuesta = cat.value;
  pintarGuardados();
  aviso(r.estado === 'cambiado' ? 'Categoría cambiada' : 'Guardado en tus artículos');
  $('#guardado-cat').value = catPuesta; // lo siguiente suele ser de la misma categoría
  $('#guardado-texto').focus();
}

function usarGuardado(id) {
  const g = datos.catalogo.find((x) => x.id === id);
  if (!g) return;
  const r = C.añadirArticulo(datos.compra, g.texto, Date.now(), g.categoria);
  if (r.estado === 'repetido') { aviso('Ya está en la lista'); return; }
  const antes = datos.compra;
  datos.compra = r.lista;
  if (!guardar()) { datos.compra = antes; return; }
  pintarCompra();
}

function borrarGuardado(id) {
  datos.catalogo = datos.catalogo.filter((x) => x.id !== id);
  guardar();
  if (!datos.catalogo.length) editandoGuardados = false;
  pintarGuardados();
}

function marcarCompra(id) {
  datos.compra = C.marcarArticulo(datos.compra, id);
  guardar();
  pintarCompra();
}

function borrarDeCompra(id) {
  datos.compra = datos.compra.filter((x) => x.id !== id);
  guardar();
  pintarCompra();
}

async function limpiarCompra() {
  const n = C.ordenCompra(datos.compra).comprados.length;
  if (!n) return;
  const ok = await confirmar({
    titulo: `¿Quitar ${plural(n, 'cosa comprada', 'cosas compradas')}?`,
    texto: 'Salen de la lista. Lo que falta por comprar se queda.',
    si: 'Quitar',
    peligro: false,
  });
  if (!ok) return;
  datos.compra = C.quitarComprados(datos.compra);
  guardar();
  aviso('Lista limpia');
  pintarCompra();
}

// ---------- Sincronizar entre aparatos (casero) ----------
// Una copia cifrada en un repo privado de GitHub; el «código» (llave de GitHub + clave de cifrado) se pega en cada aparato.
const CLAVE_SINCRO = 'finanzas.sincro.v1';
let sincronizando = false;
let temporizadorSincro = null;

function leerSincro() {
  try { return JSON.parse(localStorage.getItem(CLAVE_SINCRO) || 'null'); } catch (e) { return null; }
}
function guardarSincro(e) {
  try { if (e) localStorage.setItem(CLAVE_SINCRO, JSON.stringify(e)); else localStorage.removeItem(CLAVE_SINCRO); } catch (x) { /* nada */ }
}

// Pasados unos segundos sin tocar nada, sube lo nuevo.
function programarSincro() {
  if (!leerSincro()) return;
  clearTimeout(temporizadorSincro);
  temporizadorSincro = setTimeout(() => sincronizar(false), 4000);
}

// «Vacío» = recién instalada: sin movimientos, deudas ni nada que se perdiera al traer lo del otro aparato.
// También cuenta como "algo hecho" haber cambiado categorías, cuentas o ajustes respecto a los de fábrica: si no, esos cambios no se subirían.
const datosVacios = () => {
  const ini = C.datosIniciales();
  const igual = (k) => JSON.stringify(datos[k]) === JSON.stringify(ini[k]);
  return !datos.movimientos.length && !datos.transferencias.length && !datos.deudas.length
    && !datos.eventos.length && !datos.compra.length && !datos.catalogo.length
    && igual('categorias') && igual('cuentas') && igual('moneda') && igual('inicioAño') && igual('cambiosFijos') && igual('prevision');
};

async function sincronizar(manual) {
  const est = leerSincro();
  if (!est) return;
  if (sincronizando) { if (!manual) programarSincro(); return; }
  const cod = S.leerCodigo(est.codigo);
  if (!cod) { if (manual) aviso('El código de sincronización no es válido'); return; }
  sincronizando = true;
  try {
    const remoto = await S.bajar(cod.token);
    const texto = JSON.stringify(datos);
    const hLocal = await S.huella(texto);
    const decision = S.decidir({
      hayRemoto: !remoto.vacio,
      remotoCambio: !remoto.vacio && remoto.sha !== est.sha,
      localCambio: hLocal !== est.huella,
      localVacio: datosVacios(),
    });
    let traer = decision === 'traer';
    let subir = decision === 'subir';
    if (decision === 'preguntar') {
      const usarOtro = await confirmar({
        titulo: 'Este aparato y el otro han cambiado',
        texto: 'Los dos tienen cosas distintas. ¿Quieres quedarte con lo del otro aparato? Lo de este se sustituiría (se guarda una copia por si acaso).',
        si: 'Usar lo del otro', peligro: false,
      });
      if (usarOtro) traer = true;
      else {
        const usarEste = await confirmar({
          titulo: '¿Entonces quedarte con lo de este aparato?',
          texto: 'Lo que hay subido del otro aparato se sustituiría por lo de este.',
          si: 'Usar lo de este', peligro: false,
        });
        if (usarEste) subir = true;
        else { if (manual) aviso('No he cambiado nada'); return; }
      }
    }
    if (traer) {
      const plano = await S.descifrar(remoto.archivo, cod.clave);
      const r = plano && (() => { try { return C.validarCopia(JSON.parse(plano)); } catch (e) { return null; } })();
      if (!r || !r.ok) { aviso('No he podido leer lo subido: la clave no coincide'); return; }
      try { localStorage.setItem(CLAVE_DATOS + '-rescate', texto); } catch (e) { /* sin sitio */ }
      datos = conIconos(r.datos);
      C.ponerCambiosFijos(datos.cambiosFijos);
      año = añoDeHoy();
      guardar();
      guardarSincro({ ...est, sha: remoto.sha, huella: await S.huella(JSON.stringify(datos)), ultimo: new Date().toISOString() });
      pintar();
      if (manual) aviso('Traído lo del otro aparato');
      return;
    }
    if (subir) {
      const archivo = await S.cifrar(texto, cod.clave);
      let sha;
      try { sha = await S.subir(cod.token, archivo, remoto.vacio ? null : remoto.sha); } catch (e) {
        if (e.message === 'CONFLICTO') { if (manual) aviso('El otro aparato acaba de subir cambios; vuelve a pulsar Sincronizar'); return; }
        throw e;
      }
      guardarSincro({ ...est, sha, huella: hLocal, ultimo: new Date().toISOString() });
      if (manual) aviso('Subido, el otro aparato ya lo puede traer');
      if (vista === 'ajustes') pintar();
      return;
    }
    guardarSincro({ ...est, sha: remoto.vacio ? null : remoto.sha, huella: hLocal, ultimo: new Date().toISOString() });
    if (manual) aviso('Ya está todo al día');
    if (vista === 'ajustes') pintar();
  } catch (e) {
    if (manual) aviso(e.message || 'No he podido sincronizar');
  } finally {
    sincronizando = false;
  }
}

async function activarSincro(texto) {
  const cod = S.leerCodigo(texto);
  if (!cod) { aviso('Ese código no es válido. Pégalo entero, como te lo mandaron'); return; }
  try {
    const remoto = await S.bajar(cod.token);
    if (!remoto.vacio && (await S.descifrar(remoto.archivo, cod.clave)) === null) { aviso('La clave del código no coincide con la de lo subido'); return; }
  } catch (e) { aviso(e.message || 'No he podido comprobar el código'); return; }
  guardarSincro({ codigo: String(texto).trim().replace(/\s+/g, ''), sha: null, huella: null, ultimo: null });
  aviso('Sincronización activada');
  await sincronizar(true);
  pintar();
}

async function quitarSincro() {
  const ok = await confirmar({ titulo: '¿Dejar de sincronizar este aparato?', texto: 'Tus datos se quedan aquí tal cual. Lo ya subido no se borra.', si: 'Dejar de sincronizar' });
  if (!ok) return;
  guardarSincro(null);
  pintar();
}

function tarjetaSincro() {
  const est = leerSincro();
  if (!est) {
    return `<div class="tarjeta">
      <h2>Sincronizar con otro aparato</h2>
      <p class="explica">Para ver lo mismo en el móvil y en la computadora. Lo que se sube va cifrado: solo se puede leer con tu código. Pega aquí el código que te mandó Luca (una sola vez en cada aparato).</p>
      <label class="campo"><span>Código de sincronización</span><input id="sincro-codigo" type="text" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="FIN1-…"></label>
      <button type="button" class="boton" data-accion="sincro-activar">Activar</button>
    </div>`;
  }
  const cuando = est.ultimo ? new Date(est.ultimo).toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short' }) : 'todavía no';
  return `<div class="tarjeta">
      <h2>Sincronizar con otro aparato</h2>
      <p class="explica">Activada en este aparato. Se sube sola unos segundos después de cada cambio y se mira al abrir la app. Última vez: ${esc(cuando)}.</p>
      <div class="botones-col">
        <button type="button" class="boton" data-accion="sincro-ahora">Sincronizar ahora</button>
        <button type="button" class="boton-linea" data-accion="sincro-quitar">Dejar de sincronizar este aparato</button>
      </div>
    </div>`;
}

// ---------- Copia de seguridad ----------

async function exportar() {
  const texto = JSON.stringify({ app: 'finanzas-personales', exportado: new Date().toISOString(), ...datos }, null, 2);
  const nombre = `mis-cuentas-copia-${C.hoyISO()}.json`;
  const blob = new Blob([texto], { type: 'application/json' });
  try {
    const archivo = new File([blob], nombre, { type: 'application/json' });
    if (navigator.canShare && navigator.canShare({ files: [archivo] })) {
      await navigator.share({ files: [archivo], title: 'Copia de Mis cuentas' });
      return;
    }
  } catch (e) {
    if (e && e.name === 'AbortError') return; // la persona canceló el menú de compartir
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = nombre;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  aviso('Copia guardada en Descargas');
}

async function importar(archivo) {
  let r;
  try {
    r = C.validarCopia(JSON.parse(await archivo.text()));
  } catch (e) {
    r = { ok: false, error: 'Ese archivo no es una copia de esta app.' };
  }
  if (!r.ok) { aviso(r.error); return; }
  const n = r.datos.movimientos.length;
  // Una copia de antes del calendario, la lista de compra o las deudas no los borra: se quedan los de este móvil.
  const guarda = [];
  if (!r.trae.eventos && datos.eventos.length) { r.datos.eventos = datos.eventos; guarda.push('el calendario'); }
  if (!r.trae.compra && datos.compra.length) { r.datos.compra = datos.compra; guarda.push('la lista de compra'); }
  if (!r.trae.catalogo && datos.catalogo.length) { r.datos.catalogo = datos.catalogo; guarda.push('tus artículos de compra'); }
  if (!r.trae.deudas && datos.deudas.length) { r.datos.deudas = datos.deudas; guarda.push('tus deudas'); }
  const extra = [];
  if (r.trae.eventos && r.datos.eventos.length) extra.push(plural(r.datos.eventos.length, 'fecha en el calendario', 'fechas en el calendario'));
  if (r.datos.transferencias.length) extra.push(plural(r.datos.transferencias.length, 'paso entre cuentas', 'pasos entre cuentas'));
  if (r.trae.deudas && r.datos.deudas.length) extra.push(plural(r.datos.deudas.length, 'deuda', 'deudas'));
  if (r.trae.compra && r.datos.compra.length) extra.push(plural(r.datos.compra.length, 'cosa en la lista de compra', 'cosas en la lista de compra'));
  const ok = await confirmar({
    titulo: '¿Recuperar esta copia?',
    texto: `Tiene ${n} movimiento${n === 1 ? '' : 's'}${extra.length ? `, ${extra.join(', ')}` : ''}. Sustituye todo lo que hay ahora en este móvil${guarda.length ? `, salvo ${guarda.join(' y ')}, que la copia no trae` : ''}.`,
    si: 'Recuperar',
    peligro: false,
  });
  if (!ok) return;
  datos = conIconos(r.datos);
  C.ponerCambiosFijos(datos.cambiosFijos);
  año = añoDeHoy();
  guardar();
  aviso(r.descartados ? `Copia recuperada (${r.descartados} movimientos no se pudieron leer)` : 'Copia recuperada');
  pintar();
}

// ---------- Traer datos de Wallet ----------

const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;

async function traerWallet(archivo) {
  let r;
  try {
    r = C.leerWallet(await archivo.text());
  } catch (e) {
    r = { ok: false, error: 'No he podido leer el archivo.' };
  }
  if (!r.ok) { aviso(r.error); return; }
  const p = C.prepararWallet(r.filas, datos);
  const n = p.movimientos.length;
  const lista = [];
  if (n) {
    lista.push(`Del ${C.fechaDMA(p.desde)} al ${C.fechaDMA(p.hasta)}`);
    if (p.cuentasNuevas.length) lista.push(`${plural(p.cuentasNuevas.length, 'cuenta nueva', 'cuentas nuevas')}: ${p.cuentasNuevas.map((c) => c.nombre).join(', ')}`);
    if (p.categoriasNuevas.length) lista.push(plural(p.categoriasNuevas.length, 'categoría nueva', 'categorías nuevas'));
  }
  if (p.transferencias) lista.push(`${plural(p.transferencias, 'transferencia', 'transferencias')} entre tus cuentas: no se traen`);
  if (p.duplicados) lista.push(`${plural(p.duplicados, 'movimiento ya estaba', 'movimientos ya estaban')}: no se repiten`);
  if (p.otraMoneda) lista.push(`${plural(p.otraMoneda, 'movimiento', 'movimientos')} en una moneda que la app no tiene: no se traen`);
  if (p.rotas) lista.push(`${plural(p.rotas, 'fila no se ha podido leer', 'filas no se han podido leer')}`);
  if (!n) {
    await confirmar({ titulo: 'No hay nada nuevo que traer', texto: 'Todo lo de este archivo ya está en la app o no se trae.', lista, si: 'Vale', peligro: false, soloAceptar: true });
    return;
  }
  const ok = await confirmar({
    titulo: `¿Traer ${plural(n, 'movimiento', 'movimientos')} de Wallet?`,
    texto: 'Se añaden a lo que ya tienes; no se borra nada.',
    lista,
    si: 'Traer',
    peligro: false,
  });
  if (!ok) return;
  datos.cuentas.push(...p.cuentasNuevas);
  // Las cuentas que ya había sin moneda propia toman la de lo que se trae (la de su Wallet).
  const sinMoneda = [];
  for (const mc of p.monedasCuentas) {
    const c = datos.cuentas.find((x) => x.id === mc.id);
    if (c && !c.moneda) { c.moneda = mc.moneda; sinMoneda.push(c); }
  }
  datos.categorias.push(...p.categoriasNuevas);
  datos.movimientos.push(...p.movimientos);
  if (!guardar()) {
    // No cabe o no se puede guardar: se deshace para no quedarse a medias.
    const nuevos = new Set(p.movimientos.map((m) => m.id));
    datos.movimientos = datos.movimientos.filter((m) => !nuevos.has(m.id));
    datos.cuentas = datos.cuentas.filter((c) => !p.cuentasNuevas.includes(c));
    for (const c of sinMoneda) delete c.moneda;
    datos.categorias = datos.categorias.filter((c) => !p.categoriasNuevas.includes(c));
    return;
  }
  mes = C.claveMes(p.hasta);
  año = C.inicioDelAño(mes, datos.inicioAño);
  aviso(`Listo: ${plural(n, 'movimiento traído', 'movimientos traídos')} de Wallet`);
  pintar();
}

async function borrarTodo() {
  const ok = await confirmar({
    titulo: '¿Borrar todo?',
    texto: 'Se borran todos los movimientos, pasos entre cuentas, deudas, categorías, cuentas y presupuestos de este móvil. Si no tienes una copia, no se podrá recuperar.',
    si: 'Borrar todo',
  });
  if (!ok) return;
  const { moneda, inicioAño, eventos, compra, catalogo, cambiosFijos } = datos;
  datos = C.datosIniciales();
  Object.assign(datos, { moneda, inicioAño, eventos, compra, catalogo, cambiosFijos }); // el calendario y la lista de compra se quedan
  C.ponerCambiosFijos(datos.cambiosFijos);
  guardar();
  aviso('Todo borrado');
  pintar();
}

// ---------- Eventos ----------

document.addEventListener('click', (e) => {
  const nav = e.target.closest('[data-vista]');
  if (nav) { vista = nav.dataset.vista; pintar(); window.scrollTo(0, 0); return; }

  const chip = e.target.closest('#mov-categorias .chip');
  if (chip) { pintarChips(chip.dataset.cat); return; }
  const chip2 = e.target.closest('#mov-categorias2 .chip');
  if (chip2) { pintarChips(chip2.dataset.cat, 2); return; }
  const chipTrans = e.target.closest('#trans-desde .chip, #trans-hacia .chip');
  if (chipTrans) {
    for (const b of chipTrans.parentElement.querySelectorAll('.chip')) b.setAttribute('aria-checked', String(b === chipTrans));
    $('#trans-error').hidden = true;
    actualizarTrans();
    return;
  }
  const chipCuenta = e.target.closest('#mov-cuentas .chip');
  if (chipCuenta) {
    // Tocar otra vez la cuenta elegida la quita: el movimiento queda «Sin cuenta» (v0.29).
    const quitar = chipCuenta.getAttribute('aria-checked') === 'true';
    for (const b of document.querySelectorAll('#mov-cuentas .chip')) b.setAttribute('aria-checked', String(!quitar && b === chipCuenta));
    pistaCuenta();
    return;
  }

  const el = e.target.closest('[data-accion]');
  if (!el) return;
  switch (el.dataset.accion) {
    case 'nuevo': if (vista === 'calendario') abrirEvento(); else abrirMovimiento(); break;
    case 'cal-dia': diaSel = el.dataset.fecha; pintarCalendario(); break;
    case 'nuevo-evento': abrirEvento(null, el.dataset.fecha); break;
    case 'editar-evento': abrirEvento(el.dataset.id); break;
    case 'borrar-evento': borrarEvento(); break;
    case 'compra-marcar': marcarCompra(el.dataset.id); break;
    case 'compra-borrar': borrarDeCompra(el.dataset.id); break;
    case 'compra-limpiar': limpiarCompra(); break;
    case 'guardado-usar': usarGuardado(el.dataset.id); break;
    case 'guardado-borrar': borrarGuardado(el.dataset.id); break;
    case 'guardado-editar': editandoGuardados = !editandoGuardados; pintarGuardados(); break;
    case 'editar-mov': abrirMovimiento(el.dataset.id); break;
    case 'borrar-mov': borrarMovimiento(); break;
    case 'editar-trans': abrirTransferencia(el.dataset.id); break;
    case 'borrar-trans': borrarTransferencia(); break;
    case 'dividir-mov': mostrarDivision(true); break;
    case 'quitar-division': mostrarDivision(false); break;
    case 'editar-cat': abrirCategoria(el.dataset.id); break;
    case 'plegar-cat':
      if (!catAbiertas.delete(el.dataset.id)) catAbiertas.add(el.dataset.id);
      pintarAjustes();
      break;
    case 'plegar-todas':
      catAbiertas = catAbiertas.size ? new Set() : new Set(datos.categorias.filter((c) => C.hijasDe(datos.categorias, c.id).length).map((c) => c.id));
      pintarAjustes();
      break;
    case 'nueva-cat': catDesdeMov = null; abrirCategoria(); break;
    case 'nueva-cat-mov':
      catDesdeMov = { parte: Number(el.dataset.parte) || 1, idsAntes: new Set(datos.categorias.map((x) => x.id)) };
      abrirCategoria(null, tipoMov());
      break;
    case 'borrar-cat': borrarCategoria(); break;
    case 'archivar-cat': archivarCategoria(); break;
    case 'ver-movs-cat': { const id = editandoCat; $('#dlg-cat').close(); verMovimientosDeCat(id); break; }
    case 'editar-mov-de-cat': $('#dlg-movs-cat').close(); abrirMovimiento(el.dataset.id); break;
    case 'pasar-cat': mostrarPasar(); break;
    case 'pasar-cat-ok': pasarCategoria(); break;
    case 'mover-texto': abrirMover(); break;
    case 'mover-a-cat': { const id = editandoCat; $('#dlg-cat').close(); abrirMover(id); break; }
    case 'mover-ok': moverPorTexto(); break;
    case 'sel-abrir-mes': abrirSeleccion(); break;
    case 'bus-limpiar': limpiarBuscador(); break;
    case 'ver-etiqueta': {
      limpiarBuscador();
      $('#bus-etiqueta').value = el.dataset.etiqueta;
      $('#buscador').open = true;
      vista = 'movimientos';
      pintar();
      window.scrollTo(0, 0);
      break;
    }
    case 'sel-abrir-cat': { const id = listaDeCat; $('#dlg-movs-cat').close(); abrirSeleccion(id); break; }
    case 'sel-todos': {
      const todos = selMarcados.size !== selIds.length;
      selMarcados = new Set(todos ? selIds : []);
      for (const i of document.querySelectorAll('#sel-lista input')) i.checked = todos;
      contarSeleccion();
      break;
    }
    case 'sel-ok': moverSeleccion(); break;
    case 'organizar': abrirLista(); break;
    case 'lista-ver': verLista(); break;
    case 'lista-cancelar': cancelarLista(); break;
    case 'lista-aplicar': aplicarLista(); break;
    case 'editar-cuenta': abrirCuenta(el.dataset.id); break;
    case 'nueva-cuenta': abrirCuenta(); break;
    case 'borrar-cuenta': borrarCuenta(); break;
    case 'ver-sin-cuenta': verSinCuenta(); break;
    case 'ficha-cuenta': tocarFicha(el.dataset.id); break;
    case 'fichas-ver-mas': { const y = window.scrollY; cuentasVerHasta += 30; pintarResumen(); window.scrollTo(0, y); break; }
    case 'fichas-limpiar': { const y = window.scrollY; cuentasSel = []; pintarResumen(); window.scrollTo(0, y); break; }
    case 'sin-cuenta-todos': asignarTodosSinCuenta(); break;
    case 'deshacer-asignacion': deshacerAsignacion(); break;
    case 'olvidar-deshacer': guardarDeshacer(null); pintar(); if ($('#dlg-sin-cuenta').open) verSinCuenta(); break;
    case 'aviso-boton': { const f = accionAviso; $('#toast').hidden = true; accionAviso = null; if (f) f(); break; }
    case 'editar-mov-sin-cuenta': $('#dlg-sin-cuenta').close(); listaSinCuentaAbierta = true; abrirMovimiento(el.dataset.id); break;
    case 'editar-trans-sin-cuenta': $('#dlg-sin-cuenta').close(); listaSinCuentaAbierta = true; abrirTransferencia(el.dataset.id); break;
    case 'a-cuenta-ok': if (alElegirCuenta) alElegirCuenta(); break;
    case 'poner-saldo-hoy': guardarCuenta({ desdeHoy: true }); break;
    case 'cuenta-a-deuda': mostrarCuentaADeuda(); break;
    case 'cuenta-a-deuda-ok': pasarCuentaADeuda(); break;
    case 'editar-deuda': abrirDeuda(el.dataset.id); break;
    case 'nueva-deuda': abrirDeuda(); break;
    case 'borrar-deuda': borrarDeuda(); break;
    case 'nuevo-abono': abrirAbono(); break;
    case 'borrar-abono': borrarAbono(el.dataset.id); break;
    case 'editar-esperado': abrirEsperado(el.dataset.id); break;
    case 'nuevo-esperado': abrirEsperado(); break;
    case 'borrar-esperado': borrarEsperado(); break;
    case 'esp-pegar': $('#esp-pegar-bloque').hidden = false; $('#esp-pegar-texto').focus(); break;
    case 'esp-rellenar': rellenarMesesEsperado(); break;
    case 'rej-año': moverRejilla(el.dataset.rejilla, Number(el.dataset.n)); break;
    case 'rej-pegar': { const b = contRejilla(el.dataset.rejilla).querySelector('.rejilla-pegar'); b.hidden = false; b.querySelector('textarea').focus(); break; }
    case 'rej-rellenar': rellenarRejilla(el.dataset.rejilla); break;
    case 'ver-proyeccion': vistaPrevia = vista; vista = 'proyeccion'; pintar(); window.scrollTo(0, 0); break;
    case 'ver-presupuesto': if (vista !== 'proyeccion') vistaPrevia = vista; vista = 'presupuesto'; añoPres = null; pintar(); window.scrollTo(0, 0); break;
    case 'foto-guardar': guardarFoto(); break;
    case 'ver-fotos': vistaFotos = vista; fotoAbierta = null; vista = 'fotos'; pintar(); window.scrollTo(0, 0); break;
    case 'foto-abrir': fotoAbierta = el.dataset.id; pintarFotos(); window.scrollTo(0, 0); break;
    case 'foto-borrar': borrarFoto(fotoAbierta); break;
    case 'foto-volver':
      if (fotoAbierta) fotoAbierta = null; else vista = vistaFotos === 'proyeccion' ? 'proyeccion' : 'presupuesto';
      pintar(); window.scrollTo(0, 0); break;
    case 'pres-volver': vista = vistaPrevia && vistaPrevia !== 'presupuesto' ? vistaPrevia : 'resumen'; pintar(); window.scrollTo(0, 0); break;
    case 'pres-año': añoPres = C.moverMes(añoPres || añoDeHoy(), 12 * Number(el.dataset.n)); pintarPresupuesto(); break;
    case 'pres-prom': copiarPromedio(el.dataset.cat); break;
    case 'pres-subs': {
      const { filas } = modeloPresupuesto();
      const plegadas = plegadasPres(filas);
      const todas = idsConHijas(filas);
      presPlegadas = new Set(todas.every((id) => plegadas.has(id)) ? [] : todas);
      guardarPlegadasPres();
      pintarPresupuesto();
      break;
    }
    case 'pres-plegar': {
      const plegadas = plegadasPres(modeloPresupuesto().filas);
      const id = el.dataset.cat;
      if (plegadas.has(id)) plegadas.delete(id); else plegadas.add(id);
      guardarPlegadasPres();
      repintarPresupuestoEnSitio();
      break;
    }
    case 'pres-usar': datos.prevision = { ...(datos.prevision || C.previsionInicial()), modo: 'presupuestos' }; guardar(); pintarPresupuesto(); break;
    case 'proy-volver': vista = vistaPrevia || 'resumen'; pintar(); window.scrollTo(0, 0); break;
    case 'poner-previsto': abrirPrevisto(); break;
    case 'cerrar': el.closest('dialog').close(); break;
    // En el Historial las flechas mueven de año en año.
    // Con un rango de meses, las flechas lo mueven de su propia longitud.
    case 'mes-anterior': if (vista === 'historial') moverPeriodo(-1); else mes = C.moverMes(mes, -1); pintar(); break;
    case 'mes-siguiente': if (vista === 'historial') moverPeriodo(1); else mes = C.moverMes(mes, 1); pintar(); break;
    case 'mes-hoy': if (vista === 'historial') { rango = null; año = añoDeHoy(); } else { mes = C.claveMes(C.hoyISO()); diaSel = null; } pintar(); break;
    case 'periodo-ultimos': {
      const hoy = C.claveMes(C.hoyISO());
      rango = { desde: C.moverMes(hoy, 1 - Number(el.dataset.n)), hasta: hoy };
      pintar();
      break;
    }
    case 'periodo-año': rango = null; pintar(); break;
    case 'sincro-activar': activarSincro($('#sincro-codigo').value); break;
    case 'sincro-ahora': sincronizar(true).then(() => { if (vista === 'ajustes') pintar(); }); break;
    case 'sincro-quitar': quitarSincro(); break;
    case 'exportar': exportar(); break;
    case 'importar': $('#archivo-importar').value = ''; $('#archivo-importar').click(); break;
    case 'wallet': $('#archivo-wallet').value = ''; $('#archivo-wallet').click(); break;
    case 'borrar-todo': borrarTodo(); break;
    case 'actualizar': actualizarApp(); break;
    default: break;
  }
});

// Los selectores "Desde/Hasta" del Historial se pintan con la vista, así que se escuchan en su contenedor.
$('#vista-historial').addEventListener('change', (e) => {
  if (e.target.id !== 'per-desde' && e.target.id !== 'per-hasta') return;
  const desde = $('#per-desde').value;
  const hasta = $('#per-hasta').value;
  rango = desde <= hasta ? { desde, hasta } : { desde: hasta, hasta: desde };
  pintar();
});

// Al cerrar un movimiento abierto desde la lista de una categoría, se vuelve a la lista (ya sin el que se movió).
$('#dlg-mov').addEventListener('close', () => {
  setTimeout(() => {
    if (!listaDeCat || $('#dlg-mov').open || $('#dlg-movs-cat').open) return;
    // Si lo que sigue es "¿Borrar?", no se vuelve a la lista.
    if ($('#dlg-confirmar').open) listaDeCat = null;
    else verMovimientosDeCat(listaDeCat);
  }, 0);
});
$('#dlg-movs-cat').addEventListener('close', () => {
  setTimeout(() => { if (!$('#dlg-mov').open && !$('#dlg-movs-cat').open) listaDeCat = null; }, 0);
});

// Lo mismo con la lista «Sin cuenta» (v0.27): al cerrar el movimiento o el paso que se abrió desde ella, se vuelve.
for (const sel of ['#dlg-mov', '#dlg-trans']) {
  $(sel).addEventListener('close', () => {
    setTimeout(() => {
      if (!listaSinCuentaAbierta || $('#dlg-mov').open || $('#dlg-trans').open || $('#dlg-sin-cuenta').open) return;
      if ($('#dlg-confirmar').open) listaSinCuentaAbierta = false;
      else verSinCuenta();
    }, 0);
  });
}
$('#dlg-sin-cuenta').addEventListener('close', () => {
  setTimeout(() => {
    if (!$('#dlg-mov').open && !$('#dlg-trans').open && !$('#dlg-sin-cuenta').open) listaSinCuentaAbierta = false;
  }, 0);
});

// "Mover por texto": la vista previa cambia según se escribe, se elige la categoría o se quita una marca.
$('#mover-texto').addEventListener('input', pintarMover);
// Buscador de Movimientos (v0.30): cada cambio vuelve a buscar; al plegarlo se ve otra vez el mes.
$('#form-buscar').addEventListener('input', () => { if (!pintarBusqueda()) pintarMovimientos(); });
$('#form-buscar').addEventListener('submit', (e) => { e.preventDefault(); document.activeElement?.blur(); });
$('#buscador').addEventListener('toggle', pintarMovimientos);
$('#mover-destino').addEventListener('change', pintarMover);
$('#mover-resultado').addEventListener('change', (e) => {
  const id = e.target.dataset && e.target.dataset.id;
  if (!id) return;
  if (e.target.checked) desmarcados.delete(id); else desmarcados.add(id);
  contarMarcados();
});

// "Seleccionar varios": cada casilla cuenta y el botón se activa con al menos una y la categoría elegida.
$('#sel-lista').addEventListener('change', (e) => {
  const id = e.target.dataset && e.target.dataset.id;
  if (!id) return;
  if (e.target.checked) selMarcados.add(id); else selMarcados.delete(id);
  contarSeleccion();
});
$('#sel-destino').addEventListener('change', () => { $('#sel-error').hidden = true; contarSeleccion(); });

$('#form-mov').addEventListener('submit', (e) => { e.preventDefault(); guardarMovimiento(); });
$('#form-trans').addEventListener('submit', (e) => { e.preventDefault(); guardarTransferencia(); });
$('#trans-sale').addEventListener('input', actualizarTrans);
$('#trans-llega').addEventListener('input', () => { llegaTocado = $('#trans-llega').value.trim() !== ''; actualizarTrans(); });
$('#trans-fecha').addEventListener('change', actualizarTrans);
// Desde "Pasar dinero entre cuentas", Gasto o Ingreso vuelven a la hoja de siempre (con la misma fecha).
for (const r of document.querySelectorAll('#form-trans input[name="trans-tipo"]')) {
  r.addEventListener('change', () => {
    if (r.value === 'transferencia' || !r.checked) return;
    const fecha = $('#trans-fecha').value;
    $('#dlg-trans').close();
    abrirMovimiento(null, r.value, C.esFechaISO(fecha) ? fecha : null);
  });
}
$('#form-cat').addEventListener('submit', (e) => { e.preventDefault(); guardarCategoria(); });
$('#form-cuenta').addEventListener('submit', (e) => { e.preventDefault(); guardarCuenta(); });
$('#cuenta-deuda-importe').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); pasarCuentaADeuda(); } });
$('#form-deuda').addEventListener('submit', (e) => { e.preventDefault(); guardarDeuda(); });
$('#form-abono').addEventListener('submit', (e) => { e.preventDefault(); guardarAbono(); });
$('#abono-con-gasto').addEventListener('change', () => { $('#abono-gasto').hidden = !$('#abono-con-gasto').checked; $('#abono-error').hidden = true; });
// Al cerrar la hoja de un abono (guardado o no), se vuelve a la ficha de su deuda.
$('#dlg-abono').addEventListener('close', () => {
  if (!volverADeuda) return;
  volverADeuda = false;
  setTimeout(() => abrirDeuda(editandoDeuda), 0);
});
$('#form-esperado').addEventListener('submit', (e) => { e.preventDefault(); guardarEsperado(); });
$('#form-previsto').addEventListener('submit', (e) => { e.preventDefault(); guardarPrevisto(); });
// Rejillas de meses (v0.40): lo que se escribe en cada mes va a su borrador, para no perderlo al cambiar de año.
document.addEventListener('input', (e) => {
  const inp = e.target.closest && e.target.closest('.rejilla input[data-mes]');
  if (!inp) return;
  const r = rejillas[inp.closest('.rejilla').dataset.rejilla];
  if (r) r.borrador.set(inp.dataset.mes, inp.value);
});
// Proyección: de dónde sale el gasto y cuántos meses ver.
$('#vista-proyeccion').addEventListener('change', (e) => {
  if (e.target.name === 'proy-modo') {
    datos.prevision = { ...(datos.prevision || C.previsionInicial()), modo: e.target.value === 'manual' ? 'manual' : 'presupuestos' };
    guardar();
    pintar();
    if (datos.prevision.modo === 'manual' && !datos.prevision.habitual && !Object.keys(datos.prevision.porMes || {}).length) abrirPrevisto();
  } else if (e.target.name === 'proy-meses') {
    mesesProy = Number(e.target.value) || 12;
    pintar();
  }
});
$('#form-evento').addEventListener('submit', (e) => { e.preventDefault(); guardarEvento(); });
$('#form-compra').addEventListener('submit', (e) => { e.preventDefault(); añadirCompra(); });
$('#compra-guardados').addEventListener('submit', (e) => { e.preventDefault(); guardarArticuloNuevo(); });
for (const r of document.querySelectorAll('#form-evento input[name="ev-tipo"]')) r.addEventListener('change', ajustarFormEvento);
$('#ev-anual').addEventListener('change', () => { anualTocado = true; });
for (const r of document.querySelectorAll('#form-mov input[name="tipo"]')) {
  r.addEventListener('change', () => {
    if (tipoMov() === 'transferencia') {
      const fecha = $('#mov-fecha').value;
      $('#dlg-mov').close();
      abrirTransferencia(null, C.esFechaISO(fecha) ? fecha : null);
      return;
    }
    pintarChips(categoriaPorDefecto(tipoMov())?.id);
    if (!$('#mov-division').hidden) { catElegida2 = null; pintarChips(null, 2); }
    actualizarBase();
  });
}
$('#mov-moneda').addEventListener('change', () => { baseTocada = false; actualizarBase(); });
$('#mov-base-moneda').addEventListener('change', () => { baseTocada = false; $('#mov-importe-base').value = ''; actualizarBase(); });
$('#mov-importe').addEventListener('input', () => { actualizarBase(); actualizarDivision(); });
$('#mov-nota').addEventListener('input', pintarParecidos);
$('#mov-etiquetas').addEventListener('input', pintarParecidos);
$('#mov-importe2').addEventListener('input', actualizarDivision);
$('#mov-fecha').addEventListener('change', actualizarBase);
$('#mov-importe-base').addEventListener('input', () => { baseTocada = $('#mov-importe-base').value.trim() !== ''; actualizarBase(); });
// Al escribir el nombre, el icono se sugiere solo (mientras no se haya puesto uno a mano).
let iconoSugerido = null;
$('#cat-nombre').addEventListener('input', () => {
  const actual = $('#cat-emoji').value.trim();
  if (actual && actual !== C.EMOJI_CATEGORIA_NUEVA && actual !== iconoSugerido) return;
  const e = C.emojiPorNombre($('#cat-nombre').value);
  if (e) { $('#cat-emoji').value = e; iconoSugerido = e; }
});
$('#cat-padre').addEventListener('change', () => {
  if ($('#cat-padre').value !== '__nueva') return;
  const tipo = tipoCat();
  borradorHija = { nombre: $('#cat-nombre').value, emoji: $('#cat-emoji').value, tipo, presupuesto: $('#cat-presupuesto').value, presMes: new Map(rejillas.cat.borrador) };
  abrirCategoria(null, tipo);
  $('#dlg-cat-titulo').textContent = 'Nueva categoría (la de arriba)';
});
// Si se cierra la de arriba sin guardarla, se vuelve a la que se estaba creando.
$('#dlg-cat').addEventListener('close', () => {
  if (!borradorHija) return;
  const b = borradorHija;
  borradorHija = null;
  abrirCategoria(null, b.tipo, b);
});
for (const r of document.querySelectorAll('#form-cat input[name="cat-tipo"]')) {
  r.addEventListener('change', () => {
    $('#cat-presupuesto-campo').hidden = tipoCat() === 'ingreso';
    pintarPadres($('#cat-padre').value);
  });
}
$('#archivo-importar').addEventListener('change', (e) => { const f = e.target.files[0]; if (f) importar(f); });
$('#archivo-wallet').addEventListener('change', (e) => { const f = e.target.files[0]; if (f) traerWallet(f); });
// Tocar fuera de una hoja la cierra.
for (const d of document.querySelectorAll('dialog.hoja')) {
  d.addEventListener('click', (e) => { if (e.target === d) d.close(); });
}

// ---------- Instalación y versiones nuevas ----------

let trabajadorEnEspera = null;

function mostrarAvisoVersion(sw) {
  trabajadorEnEspera = sw;
  $('#aviso-version').hidden = false;
}

function actualizarApp() {
  if (trabajadorEnEspera) trabajadorEnEspera.postMessage({ tipo: 'SKIP_WAITING' });
  else location.reload();
}

if ('serviceWorker' in navigator) {
  window.addEventListener('load', async () => {
    try {
      const reg = await navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' });
      if (reg.waiting && navigator.serviceWorker.controller) mostrarAvisoVersion(reg.waiting);
      reg.addEventListener('updatefound', () => {
        const nuevo = reg.installing;
        if (!nuevo) return;
        nuevo.addEventListener('statechange', () => {
          if (nuevo.state === 'installed' && navigator.serviceWorker.controller) mostrarAvisoVersion(nuevo);
        });
      });
      // Al volver a la app, mira si hay versión nueva.
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') reg.update().catch(() => {}); });
    } catch (e) { /* sin service worker la app funciona igual, solo que no sin conexión */ }
  });
  let recargando = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (recargando || !trabajadorEnEspera) return;
    recargando = true;
    location.reload();
  });
}

// Pide al navegador que no borre los datos por falta de espacio (si lo permite).
try { navigator.storage?.persist?.().catch(() => {}); } catch (e) { /* nada */ }

pintar();
// Al abrir y al volver a la app, mira si el otro aparato subió algo.
sincronizar(false);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') sincronizar(false); });
