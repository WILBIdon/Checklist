'use strict';

/* Checklist de ingreso - El Gran Gatsby.
   Un chequeo solo se muestra como hecho cuando el servidor lo confirma. */

(function () {
  const INTERVALO_MS = 4000;

  const el = (id) => document.getElementById(id);

  const pantallas = {
    clave: el('pantalla-clave'),
    lista: el('pantalla-lista'),
    admin: el('pantalla-admin')
  };

  const avisoConexion = el('aviso-conexion');
  const formClave = el('form-clave');
  const campoClave = el('clave');
  const btnEntrar = el('btn-entrar');
  const errorClave = el('error-clave');
  const nombreEvento = el('nombre-evento');

  const lista = el('lista');
  const buscador = el('buscador');
  const mensajeLista = el('mensaje-lista');
  const sinResultados = el('sin-resultados');
  const listaVacia = el('lista-vacia');
  const cTotal = el('c-total');
  const cIngresados = el('c-ingresados');
  const cPendientes = el('c-pendientes');
  const areaNombres = el('nombres');
  const mensajeAdmin = el('mensaje-admin');

  const estado = {
    invitados: [],
    resumen: { total: 0, ingresados: 0, pendientes: 0, version: -1 },
    etag: null,
    filtro: 'todos',
    consulta: '',
    ocupados: new Set(),
    temporizador: null,
    sinConexion: false
  };

  /** Filas ya creadas, por id de invitado. */
  const filas = new Map();

  // ------------------------------------------------------------ utilidades

  function normalizar(texto) {
    return String(texto)
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .trim();
  }

  function hora(iso) {
    const fecha = new Date(iso);
    if (Number.isNaN(fecha.getTime())) return '';
    return fecha.toLocaleTimeString('es-CO', { hour: 'numeric', minute: '2-digit' });
  }

  function mostrar(nombre) {
    for (const clave of Object.keys(pantallas)) {
      pantallas[clave].hidden = clave !== nombre;
    }
  }

  function aviso(nodo, texto, clase) {
    nodo.textContent = texto;
    nodo.className = 'mensaje' + (clase ? ' ' + clase : '');
    nodo.hidden = texto === '';
  }

  function conexion(perdida) {
    estado.sinConexion = perdida;
    avisoConexion.hidden = !perdida;
  }

  async function pedir(ruta, opciones = {}) {
    const respuesta = await fetch(ruta, {
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', ...(opciones.headers || {}) },
      ...opciones
    });
    conexion(false);
    return respuesta;
  }

  // ------------------------------------------- confirmar con la clave

  const capaClave = el('capa-clave');
  const campoConfirmar = el('clave-confirmar');
  const dialogoDetalle = el('dialogo-detalle');
  const dialogoError = el('dialogo-error');

  let resolverClave = null;

  /** Muestra el cuadro y devuelve la clave escrita, o null si cancelan. */
  function pedirClave(detalle) {
    dialogoDetalle.textContent = detalle;
    campoConfirmar.value = '';
    aviso(dialogoError, '');
    capaClave.hidden = false;
    campoConfirmar.focus();
    return new Promise((resolver) => {
      resolverClave = resolver;
    });
  }

  function cerrarClave(valor) {
    capaClave.hidden = true;
    campoConfirmar.value = '';
    const resolver = resolverClave;
    resolverClave = null;
    if (resolver) resolver(valor);
  }

  el('dialogo-cancelar').addEventListener('click', () => cerrarClave(null));
  el('dialogo-aceptar').addEventListener('click', () => {
    if (campoConfirmar.value === '') {
      aviso(dialogoError, 'Escribe la clave.', 'mensaje-error');
      return;
    }
    cerrarClave(campoConfirmar.value);
  });
  campoConfirmar.addEventListener('keydown', (evento) => {
    if (evento.key === 'Enter') el('dialogo-aceptar').click();
    if (evento.key === 'Escape') cerrarClave(null);
  });
  capaClave.addEventListener('click', (evento) => {
    if (evento.target === capaClave) cerrarClave(null);
  });

  // ----------------------------------------------------------------- lista

  function crearFila(invitado) {
    const fila = document.createElement('li');
    fila.className = 'fila';
    fila.dataset.id = invitado.id;

    const datos = document.createElement('div');
    datos.className = 'fila-datos';

    const nombre = document.createElement('span');
    nombre.className = 'nombre';

    const estadoTexto = document.createElement('span');
    estadoTexto.className = 'estado';

    datos.append(nombre, estadoTexto);

    const boton = document.createElement('button');
    boton.type = 'button';
    boton.className = 'fila-boton';

    fila.append(datos, boton);

    const registro = { fila, nombre, estadoTexto, boton, invitado: null, clave: '' };
    boton.addEventListener('click', () => accionar(registro));
    filas.set(invitado.id, registro);
    return registro;
  }

  function pintarFila(registro, invitado) {
    const anterior = registro.invitado;
    registro.invitado = invitado;

    if (!anterior || anterior.name !== invitado.name) {
      registro.nombre.textContent = invitado.name;
      registro.clave = normalizar(invitado.name);
    }

    const ocupado = estado.ocupados.has(invitado.id);
    registro.fila.classList.toggle('ingreso', Boolean(invitado.checkedAt));

    if (ocupado) {
      registro.boton.textContent = '…';
      registro.boton.disabled = true;
      registro.boton.setAttribute('aria-label', 'Guardando');
      return;
    }

    registro.boton.disabled = false;
    if (invitado.checkedAt) {
      registro.estadoTexto.textContent = 'Ingresó · ' + hora(invitado.checkedAt);
      registro.boton.textContent = 'Deshacer';
      registro.boton.setAttribute('aria-label', 'Deshacer el ingreso de ' + invitado.name);
    } else {
      registro.estadoTexto.textContent = 'Pendiente';
      registro.boton.textContent = 'Chequear';
      registro.boton.setAttribute('aria-label', 'Chequear a ' + invitado.name);
    }
  }

  function pintarLista() {
    const fragmento = document.createDocumentFragment();
    const vivos = new Set();

    for (const invitado of estado.invitados) {
      vivos.add(invitado.id);
      const registro = filas.get(invitado.id) || crearFila(invitado);
      pintarFila(registro, invitado);
      fragmento.append(registro.fila);
    }

    for (const [id, registro] of filas) {
      if (!vivos.has(id)) {
        registro.fila.remove();
        filas.delete(id);
      }
    }

    lista.append(fragmento); // reordena sin recrear nodos
    aplicarFiltro();
  }

  function aplicarFiltro() {
    const tokens = normalizar(estado.consulta).split(' ').filter(Boolean);
    let visibles = 0;

    for (const invitado of estado.invitados) {
      const registro = filas.get(invitado.id);
      if (!registro) continue;
      const ingreso = Boolean(invitado.checkedAt);
      const pasaFiltro =
        estado.filtro === 'todos' ||
        (estado.filtro === 'ingresados' && ingreso) ||
        (estado.filtro === 'pendientes' && !ingreso);
      const pasaBusqueda = tokens.every((t) => registro.clave.includes(t));
      const visible = pasaFiltro && pasaBusqueda;
      registro.fila.hidden = !visible;
      if (visible) visibles += 1;
    }

    const hayInvitados = estado.invitados.length > 0;
    listaVacia.hidden = hayInvitados;
    sinResultados.hidden = !(hayInvitados && visibles === 0);
    if (hayInvitados && visibles === 0 && tokens.length === 0) {
      sinResultados.textContent =
        estado.filtro === 'ingresados' ? 'Todavía no ha ingresado nadie' : 'No falta nadie';
    } else {
      sinResultados.textContent = 'No está en la lista';
    }
  }

  function pintarContadores() {
    cTotal.textContent = estado.resumen.total;
    cIngresados.textContent = estado.resumen.ingresados;
    cPendientes.textContent = estado.resumen.pendientes;
  }

  function aplicarDatos(datos) {
    estado.invitados = Array.isArray(datos.guests) ? datos.guests : [];
    estado.resumen = {
      total: datos.total || 0,
      ingresados: datos.ingresados || 0,
      pendientes: datos.pendientes || 0,
      version: datos.version
    };
    pintarContadores();
    pintarLista();
  }

  function actualizarResumen(datos) {
    estado.resumen = {
      total: datos.total,
      ingresados: datos.ingresados,
      pendientes: datos.pendientes,
      version: datos.version
    };
    estado.etag = null; // forzar una traída completa en el próximo ciclo
    pintarContadores();
  }

  // --------------------------------------------------------------- acciones

  async function accionar(registro) {
    const invitado = registro.invitado;
    if (!invitado || estado.ocupados.has(invitado.id)) return;

    const deshacer = Boolean(invitado.checkedAt);
    let clave = null;
    if (deshacer) {
      clave = await pedirClave('Vas a deshacer el ingreso de ' + invitado.name + '.');
      if (clave === null) return;
    }

    estado.ocupados.add(invitado.id);
    pintarFila(registro, invitado);
    aviso(mensajeLista, '');

    try {
      const ruta = '/api/guests/' + encodeURIComponent(invitado.id) + (deshacer ? '/uncheck' : '/check');
      const respuesta = await pedir(ruta, {
        method: 'POST',
        body: deshacer ? JSON.stringify({ password: clave }) : undefined
      });

      if (respuesta.status === 401) {
        volverAClave('La sesión expiró. Entra otra vez.');
        return;
      }
      if (respuesta.status === 403 || respuesta.status === 429) {
        const datos = await respuesta.json().catch(() => ({}));
        aviso(mensajeLista, datos.error || 'Clave incorrecta.', 'mensaje-error');
        return;
      }
      if (!respuesta.ok) {
        aviso(mensajeLista, 'No se pudo guardar. Intenta otra vez.', 'mensaje-error');
        return;
      }

      const datos = await respuesta.json();
      estado.ocupados.delete(invitado.id);

      const actualizado = { ...invitado, checkedAt: datos.guest.checkedAt };
      const indice = estado.invitados.findIndex((g) => g.id === invitado.id);
      if (indice >= 0) estado.invitados[indice] = actualizado;
      pintarFila(registro, actualizado);
      aplicarFiltro();
      actualizarResumen(datos);

      if (datos.alreadyChecked) {
        aviso(
          mensajeLista,
          invitado.name + ' ya había ingresado a las ' + hora(datos.guest.checkedAt),
          'mensaje-error'
        );
      } else if (!deshacer) {
        aviso(mensajeLista, 'Ingresó ' + invitado.name + '.', 'mensaje-ok');
      }
    } catch {
      conexion(true);
      aviso(mensajeLista, 'Sin conexión: no se guardó el chequeo.', 'mensaje-error');
    } finally {
      if (estado.ocupados.delete(invitado.id)) {
        pintarFila(registro, registro.invitado || invitado);
      }
    }
  }

  async function traerLista({ inicial = false } = {}) {
    try {
      const cabeceras = estado.etag && !inicial ? { 'If-None-Match': estado.etag } : {};
      const respuesta = await pedir('/api/guests', { headers: cabeceras });

      if (respuesta.status === 401) {
        volverAClave(inicial ? '' : 'La sesión expiró. Entra otra vez.');
        return false;
      }
      if (respuesta.status === 304) return true;
      if (!respuesta.ok) return false;

      estado.etag = respuesta.headers.get('ETag');
      aplicarDatos(await respuesta.json());
      return true;
    } catch {
      conexion(true);
      return false;
    }
  }

  function arrancarSincronizacion() {
    detenerSincronizacion();
    const ciclo = async () => {
      if (!pantallas.lista.hidden || !pantallas.admin.hidden) {
        if (estado.ocupados.size === 0 && !document.hidden) await traerLista();
      }
      estado.temporizador = window.setTimeout(ciclo, INTERVALO_MS);
    };
    estado.temporizador = window.setTimeout(ciclo, INTERVALO_MS);
  }

  function detenerSincronizacion() {
    if (estado.temporizador) window.clearTimeout(estado.temporizador);
    estado.temporizador = null;
  }

  function volverAClave(mensaje) {
    detenerSincronizacion();
    estado.etag = null;
    estado.invitados = [];
    filas.clear();
    lista.textContent = '';
    campoClave.value = '';
    mostrar('clave');
    aviso(errorClave, mensaje || '', 'mensaje-error');
    if (mensaje) errorClave.classList.add('mensaje-error');
  }

  // ----------------------------------------------------------------- eventos

  formClave.addEventListener('submit', async (evento) => {
    evento.preventDefault();
    const clave = campoClave.value;
    if (clave === '') return;

    btnEntrar.disabled = true;
    btnEntrar.textContent = 'Entrando…';
    aviso(errorClave, '');

    try {
      const respuesta = await pedir('/api/login', {
        method: 'POST',
        body: JSON.stringify({ password: clave })
      });

      if (respuesta.ok) {
        campoClave.value = '';
        await traerLista({ inicial: true });
        mostrar('lista');
        arrancarSincronizacion();
      } else {
        const datos = await respuesta.json().catch(() => ({}));
        aviso(errorClave, datos.error || 'No se pudo entrar.', 'mensaje-error');
      }
    } catch {
      conexion(true);
      aviso(errorClave, 'Sin conexión. Revisa los datos del celular.', 'mensaje-error');
    } finally {
      btnEntrar.disabled = false;
      btnEntrar.textContent = 'Entrar';
    }
  });

  buscador.addEventListener('input', () => {
    estado.consulta = buscador.value;
    aplicarFiltro();
  });

  for (const boton of document.querySelectorAll('.filtro')) {
    boton.addEventListener('click', () => {
      estado.filtro = boton.dataset.filtro;
      for (const otro of document.querySelectorAll('.filtro')) {
        const activo = otro === boton;
        otro.classList.toggle('activo', activo);
        otro.setAttribute('aria-pressed', activo ? 'true' : 'false');
      }
      aplicarFiltro();
    });
  }

  el('btn-admin').addEventListener('click', () => {
    areaNombres.value = estado.invitados.map((g) => g.name).join('\n');
    aviso(mensajeAdmin, '');
    mostrar('admin');
  });

  el('btn-volver').addEventListener('click', () => {
    mostrar('lista');
    traerLista({ inicial: true });
  });

  el('btn-salir').addEventListener('click', async () => {
    try {
      await pedir('/api/logout', { method: 'POST' });
    } catch {
      /* igual se sale en el celular */
    }
    volverAClave('');
  });

  el('btn-guardar').addEventListener('click', async () => {
    const texto = areaNombres.value;
    const cuantos = texto.split('\n').filter((l) => l.trim() !== '').length;
    if (cuantos === 0) {
      aviso(mensajeAdmin, 'Pega al menos un nombre.', 'mensaje-error');
      return;
    }
    const clave = await pedirClave(
      'Vas a reemplazar la lista por ' +
        cuantos +
        (cuantos === 1 ? ' nombre' : ' nombres') +
        '. Los chequeos de los nombres que se mantengan no se pierden.'
    );
    if (clave === null) return;

    const boton = el('btn-guardar');
    boton.disabled = true;
    boton.textContent = 'Guardando…';

    try {
      const respuesta = await pedir('/api/guests', {
        method: 'PUT',
        body: JSON.stringify({ text: texto, password: clave })
      });

      if (respuesta.status === 401) {
        volverAClave('La sesión expiró. Entra otra vez.');
        return;
      }
      if (!respuesta.ok) {
        const datos = await respuesta.json().catch(() => ({}));
        aviso(mensajeAdmin, datos.error || 'No se pudo guardar la lista.', 'mensaje-error');
        return;
      }

      const datos = await respuesta.json();
      estado.etag = respuesta.headers.get('ETag');
      aplicarDatos(datos);

      const partes = [datos.total + (datos.total === 1 ? ' nombre guardado' : ' nombres guardados')];
      if (datos.duplicados > 0) {
        partes.push(
          datos.duplicados === 1
            ? '1 repetido se guardó una sola vez'
            : datos.duplicados + ' repetidos se guardaron una sola vez'
        );
      }
      if (datos.conservados > 0) {
        partes.push(datos.conservados + ' con chequeo conservado');
      }
      aviso(mensajeAdmin, partes.join(' · ') + '.', 'mensaje-ok');
    } catch {
      conexion(true);
      aviso(mensajeAdmin, 'Sin conexión: la lista no se guardó.', 'mensaje-error');
    } finally {
      boton.disabled = false;
      boton.textContent = 'Guardar lista';
    }
  });

  window.addEventListener('online', () => {
    conexion(false);
    traerLista({ inicial: true });
  });
  window.addEventListener('offline', () => conexion(true));
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) traerLista();
  });

  // ---------------------------------------------------------------- arranque

  (async function iniciar() {
    if (!navigator.onLine) conexion(true);

    try {
      const respuesta = await pedir('/api/config');
      if (respuesta.ok) {
        const datos = await respuesta.json();
        if (datos.eventName) nombreEvento.textContent = datos.eventName;
      }
    } catch {
      /* el nombre por omisión ya está en el HTML */
    }

    const conSesion = await traerLista({ inicial: true });
    if (conSesion) {
      mostrar('lista');
      arrancarSincronizacion();
    } else {
      mostrar('clave');
      campoClave.focus();
    }
  })();
})();
