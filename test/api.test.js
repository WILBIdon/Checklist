'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { crearServidor, claveNombre } = require('../server.js');

const CLAVE = 'frase-larga-de-prueba-2026';

function carpetaTemporal() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'checklist-'));
}

function arrancar(dataDir) {
  const servidor = crearServidor({ password: CLAVE, dataDir, eventName: 'Prueba' });
  return new Promise((resolver) => {
    servidor.listen(0, '127.0.0.1', () => resolver(servidor));
  });
}

async function apagar(servidor) {
  await servidor.almacen.pendientes();
  await new Promise((resolver) => servidor.close(resolver));
}

function raiz(servidor) {
  return `http://127.0.0.1:${servidor.address().port}`;
}

async function pedir(servidor, ruta, { cookie, ...opciones } = {}) {
  const cabeceras = { 'Content-Type': 'application/json', ...(opciones.headers || {}) };
  if (cookie) cabeceras.Cookie = cookie;
  const respuesta = await fetch(raiz(servidor) + ruta, { ...opciones, headers: cabeceras });
  return respuesta;
}

async function entrar(servidor, clave = CLAVE) {
  const respuesta = await pedir(servidor, '/api/login', {
    method: 'POST',
    body: JSON.stringify({ password: clave })
  });
  const puesta = respuesta.headers.get('set-cookie') || '';
  return { respuesta, cookie: puesta.split(';')[0], puesta };
}

async function sesionConLista(servidor, nombres) {
  const { cookie } = await entrar(servidor);
  const respuesta = await pedir(servidor, '/api/guests', {
    method: 'PUT',
    cookie,
    body: JSON.stringify({ text: nombres.join('\n'), password: CLAVE })
  });
  return { cookie, datos: await respuesta.json() };
}

// ----------------------------------------------------------------- sesión

test('/health responde sin clave', async () => {
  const servidor = await arrancar(carpetaTemporal());
  try {
    const respuesta = await pedir(servidor, '/health');
    assert.equal(respuesta.status, 200);
    const datos = await respuesta.json();
    assert.equal(datos.ok, true);
    assert.equal(datos.total, 0);
  } finally {
    await apagar(servidor);
  }
});

test('sin clave no se puede ver la lista', async () => {
  const servidor = await arrancar(carpetaTemporal());
  try {
    assert.equal((await pedir(servidor, '/api/guests')).status, 401);
    assert.equal(
      (await pedir(servidor, '/api/guests/cualquiera/check', { method: 'POST' })).status,
      401
    );
    assert.equal(
      (await pedir(servidor, '/api/guests', { method: 'PUT', body: '{"text":"Ana"}' })).status,
      401
    );
  } finally {
    await apagar(servidor);
  }
});

test('clave incorrecta no entrega sesión; la correcta sí, con cookie protegida', async () => {
  const servidor = await arrancar(carpetaTemporal());
  try {
    const mala = await entrar(servidor, 'no-es-la-clave');
    assert.equal(mala.respuesta.status, 401);
    assert.equal(mala.respuesta.headers.get('set-cookie'), null);

    const buena = await entrar(servidor);
    assert.equal(buena.respuesta.status, 200);
    assert.match(buena.puesta, /HttpOnly/);
    assert.match(buena.puesta, /SameSite=Strict/);

    const lista = await pedir(servidor, '/api/guests', { cookie: buena.cookie });
    assert.equal(lista.status, 200);
  } finally {
    await apagar(servidor);
  }
});

test('una cookie alterada no sirve', async () => {
  const servidor = await arrancar(carpetaTemporal());
  try {
    const { cookie } = await entrar(servidor);
    const alterada = cookie.slice(0, -1) + (cookie.endsWith('a') ? 'b' : 'a');
    assert.equal((await pedir(servidor, '/api/guests', { cookie: alterada })).status, 401);
    const futuro = `gatsby_sesion=${Date.now() + 999999}.firmafalsa`;
    assert.equal((await pedir(servidor, '/api/guests', { cookie: futuro })).status, 401);
  } finally {
    await apagar(servidor);
  }
});

test('demasiados intentos fallidos quedan bloqueados', async () => {
  const servidor = await arrancar(carpetaTemporal());
  try {
    let ultimo = 0;
    for (let i = 0; i < 11; i++) {
      ultimo = (await entrar(servidor, 'clave-equivocada')).respuesta.status;
    }
    assert.equal(ultimo, 429);
    // con bloqueo activo, ni la clave correcta pasa hasta que expire la ventana
    assert.equal((await entrar(servidor)).respuesta.status, 429);
  } finally {
    await apagar(servidor);
  }
});

// ------------------------------------------------------------------ lista

test('cargar la lista ordena, quita repetidos y descarta líneas vacías', async () => {
  const servidor = await arrancar(carpetaTemporal());
  try {
    const { datos } = await sesionConLista(servidor, [
      'Carlos Restrepo',
      '',
      'ana maría pérez',
      '   ',
      'Ana María Pérez',
      'Beatriz Gómez'
    ]);
    assert.equal(datos.total, 3);
    assert.equal(datos.duplicados, 1);
    assert.deepEqual(
      datos.guests.map((g) => g.name),
      ['ana maría pérez', 'Beatriz Gómez', 'Carlos Restrepo']
    );
    assert.ok(datos.guests.every((g) => g.checkedAt === null));
  } finally {
    await apagar(servidor);
  }
});

test('los nombres se guardan como texto, sin interpretar HTML', async () => {
  const servidor = await arrancar(carpetaTemporal());
  try {
    const nombre = '<img src=x onerror=alert(1)>';
    const { datos } = await sesionConLista(servidor, [nombre]);
    assert.equal(datos.guests[0].name, nombre);
  } finally {
    await apagar(servidor);
  }
});

test('chequear marca la hora; el segundo chequeo avisa y conserva la primera', async () => {
  const servidor = await arrancar(carpetaTemporal());
  try {
    const { cookie, datos } = await sesionConLista(servidor, ['Ana Pérez', 'Luis Mejía']);
    const id = datos.guests[0].id;

    const primera = await (
      await pedir(servidor, `/api/guests/${id}/check`, { method: 'POST', cookie })
    ).json();
    assert.equal(primera.alreadyChecked, false);
    assert.ok(primera.guest.checkedAt);
    assert.equal(primera.ingresados, 1);
    assert.equal(primera.pendientes, 1);

    const segunda = await (
      await pedir(servidor, `/api/guests/${id}/check`, { method: 'POST', cookie })
    ).json();
    assert.equal(segunda.alreadyChecked, true);
    assert.equal(segunda.guest.checkedAt, primera.guest.checkedAt);
    assert.equal(segunda.ingresados, 1);
  } finally {
    await apagar(servidor);
  }
});

test('deshacer devuelve el invitado a pendiente', async () => {
  const servidor = await arrancar(carpetaTemporal());
  try {
    const { cookie, datos } = await sesionConLista(servidor, ['Ana Pérez']);
    const id = datos.guests[0].id;
    await pedir(servidor, `/api/guests/${id}/check`, { method: 'POST', cookie });

    const deshecho = await (
      await pedir(servidor, `/api/guests/${id}/uncheck`, {
        method: 'POST',
        cookie,
        body: JSON.stringify({ password: CLAVE })
      })
    ).json();
    assert.equal(deshecho.guest.checkedAt, null);
    assert.equal(deshecho.ingresados, 0);
    assert.equal(deshecho.pendientes, 1);
  } finally {
    await apagar(servidor);
  }
});

test('deshacer sin la clave no cambia nada, aunque la sesión esté abierta', async () => {
  const servidor = await arrancar(carpetaTemporal());
  try {
    const { cookie, datos } = await sesionConLista(servidor, ['Ana Pérez']);
    const id = datos.guests[0].id;
    await pedir(servidor, `/api/guests/${id}/check`, { method: 'POST', cookie });

    const sinClave = await pedir(servidor, `/api/guests/${id}/uncheck`, { method: 'POST', cookie });
    assert.equal(sinClave.status, 403);

    const equivocada = await pedir(servidor, `/api/guests/${id}/uncheck`, {
      method: 'POST',
      cookie,
      body: JSON.stringify({ password: 'otra-clave' })
    });
    assert.equal(equivocada.status, 403);

    const lista = await (await pedir(servidor, '/api/guests', { cookie })).json();
    assert.equal(lista.ingresados, 1, 'el ingreso debe seguir marcado');
  } finally {
    await apagar(servidor);
  }
});

test('reemplazar la lista sin la clave no la toca', async () => {
  const servidor = await arrancar(carpetaTemporal());
  try {
    const { cookie } = await sesionConLista(servidor, ['Ana Pérez', 'Luis Mejía']);

    const sinClave = await pedir(servidor, '/api/guests', {
      method: 'PUT',
      cookie,
      body: JSON.stringify({ text: 'Intruso Entro Aqui' })
    });
    assert.equal(sinClave.status, 403);

    const lista = await (await pedir(servidor, '/api/guests', { cookie })).json();
    assert.equal(lista.total, 2);
    assert.equal(lista.guests.some((g) => g.name === 'Intruso Entro Aqui'), false);
  } finally {
    await apagar(servidor);
  }
});

test('chequear no pide la clave: es un solo toque', async () => {
  const servidor = await arrancar(carpetaTemporal());
  try {
    const { cookie, datos } = await sesionConLista(servidor, ['Ana Pérez']);
    const respuesta = await pedir(servidor, `/api/guests/${datos.guests[0].id}/check`, {
      method: 'POST',
      cookie
    });
    assert.equal(respuesta.status, 200);
    assert.equal((await respuesta.json()).ingresados, 1);
  } finally {
    await apagar(servidor);
  }
});

test('un id que no existe devuelve 404', async () => {
  const servidor = await arrancar(carpetaTemporal());
  try {
    const { cookie } = await sesionConLista(servidor, ['Ana Pérez']);
    const respuesta = await pedir(servidor, '/api/guests/inventado/check', {
      method: 'POST',
      cookie
    });
    assert.equal(respuesta.status, 404);
  } finally {
    await apagar(servidor);
  }
});

test('volver a cargar la lista conserva los chequeos y los id de los nombres que siguen', async () => {
  const servidor = await arrancar(carpetaTemporal());
  try {
    const { cookie, datos } = await sesionConLista(servidor, ['Ana Pérez', 'Luis Mejía']);
    const ana = datos.guests.find((g) => g.name === 'Ana Pérez');
    await pedir(servidor, `/api/guests/${ana.id}/check`, { method: 'POST', cookie });

    const recarga = await (
      await pedir(servidor, '/api/guests', {
        method: 'PUT',
        cookie,
        body: JSON.stringify({ text: 'Ana Pérez\nSofía Arango', password: CLAVE })
      })
    ).json();

    assert.equal(recarga.total, 2);
    assert.equal(recarga.conservados, 1);
    const anaNueva = recarga.guests.find((g) => g.name === 'Ana Pérez');
    assert.equal(anaNueva.id, ana.id);
    assert.ok(anaNueva.checkedAt);
    assert.equal(recarga.guests.find((g) => g.name === 'Sofía Arango').checkedAt, null);
    assert.equal(recarga.guests.some((g) => g.name === 'Luis Mejía'), false);
  } finally {
    await apagar(servidor);
  }
});

test('los chequeos sobreviven a un reinicio del servicio', async () => {
  const carpeta = carpetaTemporal();
  const primero = await arrancar(carpeta);
  let idAna;
  try {
    const { cookie, datos } = await sesionConLista(primero, ['Ana Pérez', 'Luis Mejía']);
    idAna = datos.guests[0].id;
    await pedir(primero, `/api/guests/${idAna}/check`, { method: 'POST', cookie });
  } finally {
    await apagar(primero);
  }

  const segundo = await arrancar(carpeta);
  try {
    const { cookie } = await entrar(segundo);
    const datos = await (await pedir(segundo, '/api/guests', { cookie })).json();
    assert.equal(datos.total, 2);
    assert.equal(datos.ingresados, 1);
    const ana = datos.guests.find((g) => g.id === idAna);
    assert.ok(ana.checkedAt);
  } finally {
    await apagar(segundo);
  }
});

test('el archivo de datos queda bien formado y sin temporales', async () => {
  const carpeta = carpetaTemporal();
  const servidor = await arrancar(carpeta);
  try {
    await sesionConLista(servidor, ['Ana Pérez']);
    await servidor.almacen.pendientes();
    const archivo = path.join(carpeta, 'guests.json');
    const datos = JSON.parse(fs.readFileSync(archivo, 'utf8'));
    assert.equal(datos.guests.length, 1);
    assert.equal(fs.readdirSync(carpeta).filter((n) => n.endsWith('.tmp')).length, 0);
  } finally {
    await apagar(servidor);
  }
});

// ------------------------------------------------------- sincronización y estáticos

test('la lista sin cambios responde 304 y con cambios vuelve a 200', async () => {
  const servidor = await arrancar(carpetaTemporal());
  try {
    const { cookie, datos } = await sesionConLista(servidor, ['Ana Pérez']);
    const primera = await pedir(servidor, '/api/guests', { cookie });
    const etag = primera.headers.get('etag');
    assert.ok(etag);

    const repetida = await pedir(servidor, '/api/guests', {
      cookie,
      headers: { 'If-None-Match': etag }
    });
    assert.equal(repetida.status, 304);

    await pedir(servidor, `/api/guests/${datos.guests[0].id}/check`, { method: 'POST', cookie });
    const tras = await pedir(servidor, '/api/guests', {
      cookie,
      headers: { 'If-None-Match': etag }
    });
    assert.equal(tras.status, 200);
  } finally {
    await apagar(servidor);
  }
});

test('la interfaz se sirve y no se puede salir de public/', async () => {
  const servidor = await arrancar(carpetaTemporal());
  try {
    const inicio = await pedir(servidor, '/');
    assert.equal(inicio.status, 200);
    assert.match(inicio.headers.get('content-type'), /text\/html/);
    assert.match(await inicio.text(), /Checklist de ingreso/);

    const fuga = await fetch(`${raiz(servidor)}/..%2fserver.js`);
    assert.ok([403, 404].includes(fuga.status), `esperaba 403 o 404, llegó ${fuga.status}`);
  } finally {
    await apagar(servidor);
  }
});

test('responde rápido con 500 nombres', async () => {
  const servidor = await arrancar(carpetaTemporal());
  try {
    const nombres = Array.from({ length: 500 }, (_, i) => `Invitado Número ${i + 1}`);
    const inicio = Date.now();
    const { cookie, datos } = await sesionConLista(servidor, nombres);
    assert.equal(datos.total, 500);

    const lista = await (await pedir(servidor, '/api/guests', { cookie })).json();
    assert.equal(lista.guests.length, 500);
    const tardanza = Date.now() - inicio;
    assert.ok(tardanza < 3000, `tardó ${tardanza} ms`);
  } finally {
    await apagar(servidor);
  }
});

test('claveNombre ignora tildes y mayúsculas', () => {
  assert.equal(claveNombre('José Pérez'), claveNombre('jose perez'));
  assert.equal(claveNombre('  Ana   María  '), 'ana maria');
});
