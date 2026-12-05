'use strict';

/**
 * Checklist de ingreso "El Gran Gatsby".
 * Node 20+ sin dependencias externas. Ver PLAN.md.
 */

const http = require('node:http');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');

const PUBLIC_DIR = path.join(__dirname, 'public');

const SESSION_COOKIE = 'gatsby_sesion';
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_BODY_BYTES = 2 * 1024 * 1024;
const MAX_NAME_LENGTH = 120;
const MAX_GUESTS = 2000;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_FAILURES = 8;
const LOGIN_FAIL_DELAY_MS = 400;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.png': 'image/png'
};

const CSP = [
  "default-src 'self'",
  "img-src 'self' data:",
  "style-src 'self'",
  "script-src 'self'",
  "connect-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'"
].join('; ');

// ---------------------------------------------------------------- utilidades

/** Clave de comparación: sin tildes, sin mayúsculas, espacios colapsados. */
function claveNombre(nombre) {
  return nombre
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** Limpia un nombre pegado por el usuario. Devuelve '' si no queda nada. */
function limpiarNombre(valor) {
  return String(valor)
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_NAME_LENGTH);
}

function ordenarNombres(a, b) {
  return a.name.localeCompare(b.name, 'es', { sensitivity: 'base' });
}

function igualSegura(a, b) {
  const da = crypto.createHash('sha256').update(String(a), 'utf8').digest();
  const db = crypto.createHash('sha256').update(String(b), 'utf8').digest();
  return crypto.timingSafeEqual(da, db);
}

function firmarSesion(expira, secreto) {
  const firma = crypto.createHmac('sha256', secreto).update(String(expira)).digest('base64url');
  return `${expira}.${firma}`;
}

function sesionValida(valor, secreto) {
  if (typeof valor !== 'string') return false;
  const corte = valor.lastIndexOf('.');
  if (corte < 1) return false;
  const expira = Number(valor.slice(0, corte));
  if (!Number.isFinite(expira) || expira <= Date.now()) return false;
  const esperado = Buffer.from(firmarSesion(expira, secreto));
  const recibido = Buffer.from(valor);
  return esperado.length === recibido.length && crypto.timingSafeEqual(esperado, recibido);
}

function leerCookies(cabecera) {
  const cookies = {};
  if (!cabecera) return cookies;
  for (const parte of String(cabecera).split(';')) {
    const i = parte.indexOf('=');
    if (i < 1) continue;
    cookies[parte.slice(0, i).trim()] = decodeURIComponent(parte.slice(i + 1).trim());
  }
  return cookies;
}

function esHttps(req) {
  const reenviado = req.headers['x-forwarded-proto'];
  if (typeof reenviado === 'string' && reenviado.split(',')[0].trim() === 'https') return true;
  return Boolean(req.socket && req.socket.encrypted);
}

function ipCliente(req) {
  const reenviada = req.headers['x-forwarded-for'];
  if (typeof reenviada === 'string' && reenviada.length > 0) return reenviada.split(',')[0].trim();
  return (req.socket && req.socket.remoteAddress) || 'desconocida';
}

// -------------------------------------------------------------------- datos

function crearAlmacen(directorio) {
  const archivo = path.join(directorio, 'guests.json');
  let estado = { guests: [], version: 0 };
  let escrituras = Promise.resolve();

  function cargar() {
    fs.mkdirSync(directorio, { recursive: true });
    try {
      const crudo = fs.readFileSync(archivo, 'utf8');
      const datos = JSON.parse(crudo);
      const lista = Array.isArray(datos.guests) ? datos.guests : [];
      estado = {
        guests: lista
          .filter((g) => g && typeof g.name === 'string')
          .map((g) => ({
            id: typeof g.id === 'string' && g.id ? g.id : crypto.randomUUID(),
            name: limpiarNombre(g.name),
            checkedAt: typeof g.checkedAt === 'string' ? g.checkedAt : null
          }))
          .filter((g) => g.name !== ''),
        version: Number.isInteger(datos.version) ? datos.version : 1
      };
    } catch (error) {
      if (error.code !== 'ENOENT') {
        console.error('[datos] no se pudo leer %s: %s', archivo, error.message);
      }
      estado = { guests: [], version: 0 };
    }
  }

  function guardar() {
    const contenido = JSON.stringify(
      { guests: estado.guests, version: estado.version, updatedAt: new Date().toISOString() },
      null,
      2
    );
    escrituras = escrituras
      .then(async () => {
        const temporal = `${archivo}.${process.pid}.tmp`;
        await fsp.writeFile(temporal, contenido, 'utf8');
        await fsp.rename(temporal, archivo);
      })
      .catch((error) => {
        console.error('[datos] error al guardar:', error.message);
      });
    return escrituras;
  }

  return {
    archivo,
    cargar,
    pendientes: () => escrituras,

    resumen() {
      const total = estado.guests.length;
      let ingresados = 0;
      for (const g of estado.guests) if (g.checkedAt) ingresados += 1;
      return { total, ingresados, pendientes: total - ingresados, version: estado.version };
    },

    invitados: () => estado.guests,

    /** Reemplaza la lista conservando los chequeos de los nombres que se mantienen. */
    async reemplazar(textoOLista) {
      const crudos = Array.isArray(textoOLista) ? textoOLista : String(textoOLista).split(/\r?\n/);
      const anteriores = new Map();
      for (const g of estado.guests) anteriores.set(claveNombre(g.name), g);

      const vistos = new Map();
      let duplicados = 0;
      let vacios = 0;

      for (const crudo of crudos) {
        const nombre = limpiarNombre(crudo);
        if (nombre === '') {
          vacios += 1;
          continue;
        }
        const clave = claveNombre(nombre);
        if (vistos.has(clave)) {
          duplicados += 1;
          continue;
        }
        const previo = anteriores.get(clave);
        vistos.set(clave, {
          id: previo ? previo.id : crypto.randomUUID(),
          name: previo ? previo.name : nombre,
          checkedAt: previo ? previo.checkedAt : null
        });
        if (vistos.size >= MAX_GUESTS) break;
      }

      const nuevos = [...vistos.values()].sort(ordenarNombres);
      let conservados = 0;
      for (const g of nuevos) if (g.checkedAt) conservados += 1;

      estado = { guests: nuevos, version: estado.version + 1 };
      await guardar();
      return { total: nuevos.length, duplicados, vacios, conservados, version: estado.version };
    },

    /** Marca el ingreso. Si ya estaba, conserva la primera hora. */
    async chequear(id) {
      const invitado = estado.guests.find((g) => g.id === id);
      if (!invitado) return null;
      if (invitado.checkedAt) return { yaEstaba: true, invitado };
      invitado.checkedAt = new Date().toISOString();
      estado.version += 1;
      await guardar();
      return { yaEstaba: false, invitado };
    },

    async deshacer(id) {
      const invitado = estado.guests.find((g) => g.id === id);
      if (!invitado) return null;
      if (invitado.checkedAt) {
        invitado.checkedAt = null;
        estado.version += 1;
        await guardar();
      }
      return { invitado };
    }
  };
}

// ------------------------------------------------------------------ respuestas

function enviarJson(res, codigo, cuerpo, extra = {}) {
  const texto = JSON.stringify(cuerpo);
  res.writeHead(codigo, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(texto),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...extra
  });
  res.end(texto);
}

function leerCuerpo(req) {
  return new Promise((resolver, rechazar) => {
    const trozos = [];
    let largo = 0;
    req.on('data', (trozo) => {
      largo += trozo.length;
      if (largo > MAX_BODY_BYTES) {
        rechazar(Object.assign(new Error('La lista es demasiado grande'), { codigo: 413 }));
        req.destroy();
        return;
      }
      trozos.push(trozo);
    });
    req.on('end', () => {
      const texto = Buffer.concat(trozos).toString('utf8');
      if (texto.trim() === '') {
        resolver({});
        return;
      }
      try {
        const datos = JSON.parse(texto);
        resolver(datos && typeof datos === 'object' ? datos : {});
      } catch {
        rechazar(Object.assign(new Error('JSON invalido'), { codigo: 400 }));
      }
    });
    req.on('error', rechazar);
  });
}

async function servirEstatico(req, res, rutaPedida) {
  const relativa = rutaPedida === '/' ? 'index.html' : rutaPedida.replace(/^\/+/, '');
  const destino = path.resolve(PUBLIC_DIR, relativa);
  if (destino !== PUBLIC_DIR && !destino.startsWith(PUBLIC_DIR + path.sep)) {
    enviarJson(res, 403, { error: 'ruta no permitida' });
    return;
  }
  try {
    const info = await fsp.stat(destino);
    if (!info.isFile()) throw Object.assign(new Error('no es archivo'), { code: 'ENOENT' });
    const etiqueta = `W/"${info.size}-${Number(info.mtimeMs).toString(36)}"`;
    const cabeceras = {
      'Content-Type': MIME[path.extname(destino).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
      ETag: etiqueta,
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy': CSP
    };
    if (req.headers['if-none-match'] === etiqueta) {
      res.writeHead(304, cabeceras);
      res.end();
      return;
    }
    cabeceras['Content-Length'] = info.size;
    res.writeHead(200, cabeceras);
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    fs.createReadStream(destino).pipe(res);
  } catch {
    enviarJson(res, 404, { error: 'no encontrado' });
  }
}

// -------------------------------------------------------------------- servidor

function crearServidor({ password, dataDir, eventName = 'Jorge Eduardo' } = {}) {
  if (!password) throw new Error('Falta APP_PASSWORD');
  const almacen = crearAlmacen(dataDir);
  almacen.cargar();

  const intentos = new Map();

  function registrarFallo(ip) {
    const ahora = Date.now();
    const actual = intentos.get(ip);
    if (!actual || actual.hasta <= ahora) {
      intentos.set(ip, { fallos: 1, hasta: ahora + LOGIN_WINDOW_MS });
      return;
    }
    actual.fallos += 1;
  }

  function bloqueado(ip) {
    const ahora = Date.now();
    for (const [clave, valor] of intentos) if (valor.hasta <= ahora) intentos.delete(clave);
    const actual = intentos.get(ip);
    return Boolean(actual && actual.fallos >= LOGIN_MAX_FAILURES && actual.hasta > ahora);
  }

  function autenticado(req) {
    const cookies = leerCookies(req.headers.cookie);
    return sesionValida(cookies[SESSION_COOKIE], password);
  }

  /**
   * Las acciones delicadas (deshacer un ingreso, reemplazar la lista) exigen
   * la clave otra vez, aunque la sesion siga abierta.
   */
  function claveConfirmada(cuerpo) {
    return typeof cuerpo.password === 'string' && igualSegura(cuerpo.password, password);
  }

  function cuerpoLista() {
    const resumen = almacen.resumen();
    return {
      ...resumen,
      serverTime: new Date().toISOString(),
      guests: almacen.invitados().map((g) => ({ id: g.id, name: g.name, checkedAt: g.checkedAt }))
    };
  }

  const servidor = http.createServer(async (req, res) => {
    let url;
    try {
      url = new URL(req.url, 'http://local');
    } catch {
      enviarJson(res, 400, { error: 'peticion invalida' });
      return;
    }
    const ruta = url.pathname.replace(/\/+$/, '') || '/';
    const metodo = req.method || 'GET';

    try {
      if (ruta === '/health' && (metodo === 'GET' || metodo === 'HEAD')) {
        enviarJson(res, 200, { ok: true, ...almacen.resumen() });
        return;
      }

      if (ruta === '/api/config' && metodo === 'GET') {
        enviarJson(res, 200, { eventName });
        return;
      }

      if (ruta === '/api/login' && metodo === 'POST') {
        const ip = ipCliente(req);
        if (bloqueado(ip)) {
          enviarJson(res, 429, { error: 'Demasiados intentos. Espera unos minutos.' });
          return;
        }
        const cuerpo = await leerCuerpo(req);
        if (typeof cuerpo.password !== 'string' || !igualSegura(cuerpo.password, password)) {
          registrarFallo(ip);
          // Pequeña espera: encarece probar claves una por una.
          await new Promise((seguir) => setTimeout(seguir, LOGIN_FAIL_DELAY_MS));
          enviarJson(res, 401, { error: 'Clave incorrecta' });
          return;
        }
        intentos.delete(ip);
        const expira = Date.now() + SESSION_TTL_MS;
        const atributos = [
          `${SESSION_COOKIE}=${firmarSesion(expira, password)}`,
          'Path=/',
          'HttpOnly',
          'SameSite=Strict',
          `Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`
        ];
        if (esHttps(req)) atributos.push('Secure');
        enviarJson(res, 200, { ok: true }, { 'Set-Cookie': atributos.join('; ') });
        return;
      }

      if (ruta === '/api/logout' && metodo === 'POST') {
        enviarJson(
          res,
          200,
          { ok: true },
          { 'Set-Cookie': `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0` }
        );
        return;
      }

      if (ruta.startsWith('/api/')) {
        if (!autenticado(req)) {
          enviarJson(res, 401, { error: 'Sesion requerida' });
          return;
        }

        if (ruta === '/api/guests' && metodo === 'GET') {
          const etiqueta = `W/"v${almacen.resumen().version}"`;
          if (req.headers['if-none-match'] === etiqueta) {
            res.writeHead(304, { ETag: etiqueta, 'Cache-Control': 'no-store' });
            res.end();
            return;
          }
          enviarJson(res, 200, cuerpoLista(), { ETag: etiqueta });
          return;
        }

        if (ruta === '/api/guests' && metodo === 'PUT') {
          const cuerpo = await leerCuerpo(req);
          const ip = ipCliente(req);
          if (bloqueado(ip)) {
            enviarJson(res, 429, { error: 'Demasiados intentos. Espera unos minutos.' });
            return;
          }
          if (!claveConfirmada(cuerpo)) {
            registrarFallo(ip);
            enviarJson(res, 403, { error: 'Clave incorrecta. La lista no se tocó.' });
            return;
          }
          const entrada = Array.isArray(cuerpo.names)
            ? cuerpo.names
            : typeof cuerpo.text === 'string'
              ? cuerpo.text
              : null;
          if (entrada === null) {
            enviarJson(res, 400, { error: 'Envia "text" o "names"' });
            return;
          }
          const resultado = await almacen.reemplazar(entrada);
          enviarJson(res, 200, { ok: true, ...resultado, ...cuerpoLista() });
          return;
        }

        const chequeo = /^\/api\/guests\/([^/]+)\/(check|uncheck)$/.exec(ruta);
        if (chequeo && metodo === 'POST') {
          const id = decodeURIComponent(chequeo[1]);

          // Chequear es un toque; deshacer pide la clave otra vez.
          if (chequeo[2] === 'uncheck') {
            const cuerpo = await leerCuerpo(req);
            const ip = ipCliente(req);
            if (bloqueado(ip)) {
              enviarJson(res, 429, { error: 'Demasiados intentos. Espera unos minutos.' });
              return;
            }
            if (!claveConfirmada(cuerpo)) {
              registrarFallo(ip);
              enviarJson(res, 403, { error: 'Clave incorrecta. El ingreso sigue marcado.' });
              return;
            }
          }

          const resultado =
            chequeo[2] === 'check' ? await almacen.chequear(id) : await almacen.deshacer(id);
          if (!resultado) {
            enviarJson(res, 404, { error: 'Invitado no encontrado' });
            return;
          }
          enviarJson(res, 200, {
            ok: true,
            alreadyChecked: Boolean(resultado.yaEstaba),
            guest: {
              id: resultado.invitado.id,
              name: resultado.invitado.name,
              checkedAt: resultado.invitado.checkedAt
            },
            ...almacen.resumen()
          });
          return;
        }

        enviarJson(res, 404, { error: 'ruta no encontrada' });
        return;
      }

      if (metodo === 'GET' || metodo === 'HEAD') {
        await servirEstatico(req, res, ruta);
        return;
      }

      enviarJson(res, 405, { error: 'metodo no permitido' });
    } catch (error) {
      const codigo = error && error.codigo ? error.codigo : 500;
      if (codigo === 500) console.error('[servidor]', error);
      if (!res.headersSent) enviarJson(res, codigo, { error: error.message || 'error interno' });
      else res.end();
    }
  });

  servidor.almacen = almacen;
  return servidor;
}

function directorioDatos() {
  const volumen = process.env.RAILWAY_VOLUME_MOUNT_PATH;
  if (volumen) return volumen;
  if (process.env.DATA_DIR) return process.env.DATA_DIR;
  return path.join(__dirname, 'data');
}

if (require.main === module) {
  const password = process.env.APP_PASSWORD;
  if (!password || password.length < 4) {
    console.error('Falta APP_PASSWORD (minimo 4 caracteres). El servidor no arranca.');
    process.exit(1);
  }
  const dataDir = directorioDatos();
  const puerto = Number(process.env.PORT) || 3000;
  const servidor = crearServidor({
    password,
    dataDir,
    eventName: process.env.EVENT_NAME || 'Jorge Eduardo'
  });
  servidor.listen(puerto, () => {
    console.log('Checklist Gatsby en http://localhost:%d - datos en %s', puerto, dataDir);
  });
  for (const senal of ['SIGTERM', 'SIGINT']) {
    process.on(senal, () => {
      servidor.close(async () => {
        await servidor.almacen.pendientes();
        process.exit(0);
      });
    });
  }
}

module.exports = { crearServidor, crearAlmacen, claveNombre, limpiarNombre, directorioDatos };
