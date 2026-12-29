// ============================================================
// api/_onyx.js — Stock EN VIVO del proveedor ONYX Mayorista
//
// Lee el mismo listado que muestra el portal mayorista de ONYX
// (función interna getStock) y lo convierte en productos de la tienda.
//
// Variable de entorno en Vercel:
//   ONYX_URL  -> tu link del portal de ONYX (el que termina en /exec?tk=...)
//
// Precio de venta = precio ONYX + accesorios (USD 10) + ganancia:
//   +USD 100 si ONYX cobra menos de USD 500, +USD 125 desde USD 500.
//   Se puede cambiar con ONYX_EXTRA_USD, ONYX_MARGEN_BAJO, ONYX_MARGEN_ALTO y ONYX_CORTE_USD.
//
// Si ONYX no responde, devuelve [] (la tienda NO muestra equipos inventados).
// ============================================================

const CACHE_MS = 60 * 1000; // 1 minuto
let cache = null;

function configPrecio() {
  return {
    extra: Number(process.env.ONYX_EXTRA_USD ?? 10),
    bajo: Number(process.env.ONYX_MARGEN_BAJO ?? 100),
    alto: Number(process.env.ONYX_MARGEN_ALTO ?? 125),
    corte: Number(process.env.ONYX_CORTE_USD ?? 500)
  };
}

function precioVenta(precioOnyx) {
  const c = configPrecio();
  const p = Number(precioOnyx) || 0;
  return p + c.extra + (p < c.corte ? c.bajo : c.alto);
}

// ID numérico estable a partir del ID de ONYX (la tienda usa IDs numéricos)
function idNumerico(texto) {
  let h = 0;
  for (const ch of String(texto)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return 900000000 + (h % 99999999);
}

async function llamarOnyx() {
  const url = process.env.ONYX_URL;
  if (!url) throw new Error('Falta configurar ONYX_URL en Vercel');
  const u = new URL(url);
  const tk = u.searchParams.get('tk') || '';
  const base = `${u.origin}${u.pathname.replace(/\/exec\/?$/, '')}`;
  const request = JSON.stringify(['api', JSON.stringify(['getStock', ['', tk]]), null, [0], null, null, 1, 0]);
  const r = await fetch(`${base}/callback?nocache_id=${Date.now()}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=utf-8', 'X-Same-Domain': '1' },
    body: `request=${encodeURIComponent(request)}`,
    signal: AbortSignal.timeout(12000)
  });
  const texto = await r.text();
  if (!r.ok) throw new Error(`ONYX respondió ${r.status}`);
  const arr = JSON.parse(texto.replace(/^\)\]\}'\s*/, ''));
  const exec = arr.find(a => Array.isArray(a) && a[0] === 'op.exec');
  if (!exec) throw new Error('Respuesta de ONYX con formato desconocido');
  const datos = JSON.parse(exec[1][1]);
  if (!datos || !Array.isArray(datos.items)) throw new Error('ONYX no devolvió items');
  return datos;
}

// Foto: la de un equipo igual (modelo + color) del catálogo propio, si hay
function buscarFoto(item, catalogo) {
  const modelo = String(item.modelo || '').toLowerCase().trim();
  const color = String(item.color || '').toLowerCase().trim();
  const mismos = (catalogo || []).filter(p => String(p.nombre || '').toLowerCase().trim() === modelo && p.imagenes && p.imagenes[0]);
  const conColor = mismos.find(p => String(p.specs || '').toLowerCase().includes(color));
  if (conColor) return [conColor.imagenes[0]];
  // Foto genérica del mismo modelo y color en /img (ej. img/iphone-13-pro-max-gold.png)
  const slug = t => String(t).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const base = slug(modelo);
  const local = FOTOS_LOCALES.find(f => slug(f.replace(/\.[a-z]+$/i, '')) === `${base}-${slug(color)}`);
  if (local) return [`img/${local}`];
  if (mismos[0]) return [mismos[0].imagenes[0]];
  return [imagenGenerica(item.modelo, item.color)]; // dibujo genérico del mismo color y cámara
}

// ---------- Imagen genérica (SVG) ----------
// Dibuja la parte trasera de un iPhone genérico con el color real y la cámara del modelo.
// No es una foto del equipo: sirve para que nunca se muestre un modelo distinto.
const COLORES = {
  black: '#1f2022', 'space black': '#2e2c2e', midnight: '#232a31', graphite: '#52514f', 'space gray': '#4a4a4c',
  white: '#f2f1ed', starlight: '#efe8dc', silver: '#e3e4e5', gold: '#f2dfc2', 'rose gold': '#e9c6be',
  purple: '#d3c6e6', 'deep purple': '#5b4b6b', lavender: '#d9cde8', pink: '#f6d6d8', 'light pink': '#f8dde0',
  red: '#b3202f', 'product red': '#b3202f', blue: '#a9c3dc', 'sierra blue': '#9db6cf', 'pacific blue': '#3e5a6e',
  'deep blue': '#2f3d55', 'mist blue': '#c3d4e4', ultramarine: '#5d6bd0', teal: '#8fc9c6', green: '#c6d9c2',
  'alpine green': '#4f5f4d', sage: '#b9c5ae', yellow: '#f6e59a', coral: '#f39b8a',
  'natural titanium': '#bcb5aa', 'blue titanium': '#4d5866', 'white titanium': '#eeece6', 'black titanium': '#3b3a39',
  'desert titanium': '#c9ab8c', desert: '#c9ab8c', orange: '#e8823a', 'cosmic orange': '#e8742f'
};

function colorHex(color) {
  const c = String(color || '').toLowerCase().trim();
  if (COLORES[c]) return COLORES[c];
  const parcial = Object.keys(COLORES).sort((a, b) => b.length - a.length).find(k => c.includes(k));
  return parcial ? COLORES[parcial] : '#d7d9dc';
}

function imagenGenerica(modelo, color) {
  const m = String(modelo || '').toLowerCase();
  const pro = /pro/.test(m);
  const una = /\bair\b|\d+e\b|\bse\b/.test(m);
  const num = parseInt((m.match(/\d+/) || [0])[0], 10);
  const diagonal = !pro && !una && [13, 14, 15].includes(num);
  const fondo = colorHex(color);
  const oscuro = parseInt(fondo.slice(1, 3), 16) * 0.3 + parseInt(fondo.slice(3, 5), 16) * 0.59 + parseInt(fondo.slice(5, 7), 16) * 0.11 < 90;
  const borde = oscuro ? '#55575b' : '#c9cbcf';
  const modulo = oscuro ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.06)';
  const lente = (x, y, r) => `<circle cx="${x}" cy="${y}" r="${r + 5}" fill="${oscuro ? '#3a3b3f' : '#d5d6da'}"/><circle cx="${x}" cy="${y}" r="${r}" fill="#121316"/><circle cx="${x - r / 3}" cy="${y - r / 3}" r="${r / 4}" fill="#3d4f6b" opacity=".8"/>`;
  let lentes;
  if (pro) lentes = lente(158, 118, 20) + lente(158, 172, 20) + lente(205, 145, 20);
  else if (una) lentes = lente(160, 118, 22);
  else if (diagonal) lentes = lente(158, 118, 21) + lente(200, 160, 21);
  else lentes = lente(160, 118, 21) + lente(160, 170, 21);
  const tamModulo = pro ? 108 : (una ? 62 : 96);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400">
<defs><linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f5f6f8"/><stop offset="1" stop-color="#e7e9ed"/></linearGradient>
<linearGradient id="brillo" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".35"/><stop offset=".5" stop-color="#fff" stop-opacity="0"/></linearGradient></defs>
<rect width="400" height="400" fill="url(#bg)"/>
<ellipse cx="200" cy="372" rx="92" ry="9" fill="#000" opacity=".08"/>
<rect x="115" y="40" width="170" height="320" rx="34" fill="${fondo}" stroke="${borde}" stroke-width="5"/>
<rect x="115" y="40" width="170" height="320" rx="34" fill="url(#brillo)"/>
<rect x="128" y="${pro ? 88 : 88}" width="${tamModulo}" height="${una ? 62 : (pro ? 112 : 112)}" rx="24" fill="${modulo}"/>
${lentes}
<circle cx="${pro ? 205 : 205}" cy="${pro ? 186 : 112}" r="6" fill="${oscuro ? '#8b8d91' : '#9ea0a4'}" opacity=".7"/>
</svg>`;
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
}

const FOTOS_LOCALES = ["iPhone-17-pro-plata-Photoroom.png", "iphone-13-Green.png", "iphone-13-blue.png", "iphone-13-midnight.png", "iphone-13-pro-Grafito.png", "iphone-13-pro-max-black.png", "iphone-13-pro-max-gold.png", "iphone-13-pro-max-white.png", "iphone-13-pro-sierra-blue.png", "iphone-14-midnight.png", "iphone-14-pro-black.png", "iphone-15-Light-Pink.png", "iphone-15-negro.png", "iphone-15-pro-blanco.png", "iphone-15-pro-blue.png", "iphone-15-pro-negro.png", "iphone-15-pro-titanio-natural.png", "iphone-15-rosa.png", "iphone-16-black.png", "iphone-16-pro-max.jpg", "iphone-17-lavanda.png", "iphone-17-pro-silver.png", "iphone-17-verde.png"];

// Garantía: la que usás en tus iPhones usados del panel (la más repetida)
function garantiaHabitual(catalogo) {
  const cuenta = {};
  (catalogo || []).forEach(p => { if (p.categoria === 'iphone' && p.condicion !== 'Nuevo' && p.garantia) cuenta[p.garantia] = (cuenta[p.garantia] || 0) + 1; });
  const top = Object.entries(cuenta).sort((a, b) => b[1] - a[1])[0];
  return top ? top[0] : '1 mes con comprobante';
}

function aProducto(item, catalogo) {
  const reservado = Boolean(item._tomado) || Boolean(item.reserva) || item.estado !== 'Disponible';
  const precioOnyx = Number(item.precio) || 0;
  const bat = item.bat !== undefined && item.bat !== '' ? `${item.bat}%` : 'N/A';
  return {
    id: idNumerico(item.id),
    onyxId: String(item.id),
    fuente: 'onyx',
    nombre: String(item.modelo || item.titulo || 'iPhone').trim(),
    categoria: 'iphone',
    condicion: 'Como Nuevo',
    disponibilidad: reservado ? 'Sin stock' : 'En Stock',
    stock: reservado ? 0 : 1,
    specs: [item.gb ? `${item.gb}GB` : '', item.color || '', item.grado ? `Estética ${item.grado}` : ''].filter(Boolean).join(' · '),
    bateria: bat,
    garantia: garantiaHabitual(catalogo),
    envio: 'Envío sin cargo en Rosario',
    precioDirectoUSD: precioVenta(precioOnyx),
    tipoCotizacion: 'blue',
    imagenes: buscarFoto(item, catalogo),
    costoBaseUSD: precioOnyx + configPrecio().extra // privado: no se muestra al público
  };
}

// Devuelve los productos de ONYX (solo los disponibles, salvo incluirReservados)
async function productosOnyx(catalogo, { sinCache = false, incluirReservados = false } = {}) {
  let datos;
  if (!sinCache && cache && Date.now() - cache.ts < CACHE_MS) {
    datos = cache.datos;
  } else {
    try {
      datos = await llamarOnyx();
      cache = { ts: Date.now(), datos };
    } catch (e) {
      console.error('ONYX no disponible:', e.message);
      if (sinCache) throw e;
      return [];
    }
  }
  const lista = datos.items.map(it => aProducto(it, catalogo));
  return incluirReservados ? lista : lista.filter(p => p.disponibilidad === 'En Stock');
}

// Los iPhones usados cargados a mano eran copias del stock de ONYX:
// se ocultan para que la tienda muestre solo el stock real, en vivo.
function esCopiaManualDeOnyx(p) {
  return p && p.fuente !== 'onyx' && p.categoria === 'iphone' && p.condicion !== 'Nuevo';
}

module.exports = { productosOnyx, esCopiaManualDeOnyx, precioVenta };
