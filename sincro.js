// Sincronizar entre aparatos (casero): una copia CIFRADA de los datos en un repo privado de GitHub.
// Lo que sube está cifrado en el aparato (AES-GCM) con una clave que solo tienen ellos: en GitHub no se puede leer.
// Sin DOM ni almacenamiento: funciona con `fetch` y `crypto.subtle`, así se prueba con node.

export const REPO = 'lucasague/finanzas-sync';
export const RUTA = 'datos.enc';
const API = `https://api.github.com/repos/${REPO}/contents/${RUTA}`;
const VUELTAS = 150000; // PBKDF2

const aB64 = (buf) => {
  let s = '';
  const b = new Uint8Array(buf);
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
};
const deB64 = (t) => Uint8Array.from(atob(t), (c) => c.charCodeAt(0));
const aBytes = (t) => new TextEncoder().encode(t);

/** El código que se pega en cada aparato: «clave de GitHub» + «clave de cifrado» en un solo texto. */
export function hacerCodigo(token, clave) {
  return 'FIN1-' + btoa(unescape(encodeURIComponent(JSON.stringify({ t: token, k: clave })))).replace(/=+$/, '');
}

export function leerCodigo(texto) {
  try {
    const t = String(texto || '').trim().replace(/\s+/g, '');
    if (!t.startsWith('FIN1-')) return null;
    let b = t.slice(5);
    while (b.length % 4) b += '=';
    const o = JSON.parse(decodeURIComponent(escape(atob(b))));
    return o && o.t && o.k ? { token: o.t, clave: o.k } : null;
  } catch (e) { return null; }
}

async function claveDe(clave, sal) {
  const base = await crypto.subtle.importKey('raw', aBytes(clave), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt: sal, iterations: VUELTAS, hash: 'SHA-256' }, base,
    { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

export async function cifrar(texto, clave) {
  const sal = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const k = await claveDe(clave, sal);
  const dato = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, k, aBytes(texto));
  return JSON.stringify({ v: 1, sal: aB64(sal), iv: aB64(iv), dato: aB64(dato) });
}

/** Devuelve el texto, o null si la clave no es la buena o el archivo está dañado. */
export async function descifrar(archivo, clave) {
  try {
    const o = JSON.parse(archivo);
    const k = await claveDe(clave, deB64(o.sal));
    const t = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: deB64(o.iv) }, k, deB64(o.dato));
    return new TextDecoder().decode(t);
  } catch (e) { return null; }
}

/** Huella corta de un texto: para saber si lo de este aparato cambió desde la última vez. */
export async function huella(texto) {
  const h = await crypto.subtle.digest('SHA-256', aBytes(texto));
  return aB64(h).slice(0, 22);
}

const cabeceras = (token) => ({
  Authorization: `Bearer ${token}`,
  Accept: 'application/vnd.github+json',
  'X-GitHub-Api-Version': '2022-11-28',
});

/** Lee lo que hay subido. { vacio: true } si aún no hay nada. Lanza Error con un texto para la persona. */
export async function bajar(token) {
  let r;
  try { r = await fetch(`${API}?t=${Date.now()}`, { headers: cabeceras(token), cache: 'no-store' }); } catch (e) { throw new Error('Sin conexión'); }
  if (r.status === 404) return { vacio: true };
  if (r.status === 401 || r.status === 403) throw new Error('GitHub no acepta el código de sincronización');
  if (!r.ok) throw new Error(`GitHub respondió ${r.status}`);
  const j = await r.json();
  // Hasta 1 MB el contenido viene en la propia respuesta; más grande, se pide aparte en crudo.
  let archivo;
  if (j.content) archivo = new TextDecoder().decode(deB64(String(j.content).replace(/\n/g, '')));
  else {
    const c = await fetch(`${API}?t=${Date.now()}`, { headers: { ...cabeceras(token), Accept: 'application/vnd.github.raw+json' }, cache: 'no-store' });
    if (!c.ok) throw new Error(`GitHub respondió ${c.status}`);
    archivo = await c.text();
  }
  return { vacio: false, sha: j.sha, archivo };
}

/** Sube el archivo cifrado. `sha` es el de lo que se reemplaza (null si es el primero). Devuelve el sha nuevo. */
export async function subir(token, archivo, sha) {
  const cuerpo = { message: 'copia', content: aB64(aBytes(archivo)) };
  if (sha) cuerpo.sha = sha;
  let r;
  try { r = await fetch(API, { method: 'PUT', headers: { ...cabeceras(token), 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo) }); } catch (e) { throw new Error('Sin conexión'); }
  if (r.status === 409 || r.status === 422) throw new Error('CONFLICTO'); // alguien subió antes
  if (r.status === 401 || r.status === 403) throw new Error('GitHub no acepta el código de sincronización');
  if (!r.ok) throw new Error(`GitHub respondió ${r.status}`);
  return (await r.json()).content.sha;
}

/**
 * Decide qué hacer. Entradas: ¿hay algo subido?, ¿cambió lo subido desde la última sincronización?,
 * ¿cambió lo de este aparato?, ¿este aparato está vacío (recién instalada)?
 * Salidas: 'nada' | 'subir' | 'traer' | 'preguntar'
 */
export function decidir({ hayRemoto, remotoCambio, localCambio, localVacio }) {
  if (!hayRemoto) return localVacio ? 'nada' : 'subir';
  if (localVacio) return 'traer';
  if (remotoCambio && localCambio) return 'preguntar';
  if (remotoCambio) return 'traer';
  if (localCambio) return 'subir';
  return 'nada';
}
