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
  // Fotos elegidas a mano para cada modelo y color
  const elegida = FOTOS_ELEGIDAS[`${modelo}|${color}`];
  if (elegida) return [elegida];
  // Foto genérica del mismo modelo y color en /img (ej. img/iphone-13-pro-max-gold.png)
  const slug = t => String(t).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const base = slug(modelo);
  const local = FOTOS_LOCALES.find(f => slug(f.replace(/\.[a-z]+$/i, '')) === `${base}-${slug(color)}`);
  if (local) return [`img/${local}`];
  if (mismos[0]) return [mismos[0].imagenes[0]];
  return []; // sin foto cargada: la tienda muestra el ícono genérico (nunca otro modelo)
}

// Clave: "modelo|color" en minúsculas, tal como lo publica ONYX
const FOTO_12_NEGRO = 'img/' + encodeURIComponent('iPhone 12 negro_ vista frontal y trasera.png');
const FOTO_VIOLETA = 'img/' + encodeURIComponent('iPhone lila con fondo abstracto multicolor.png');
const FOTOS_ELEGIDAS = {
  'iphone 12|midnight': FOTO_12_NEGRO,
  'iphone 12|black': FOTO_12_NEGRO,
  'iphone 12|purple': FOTO_VIOLETA,
  'iphone 11|purple': FOTO_VIOLETA
};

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
