# Checklist de ingreso · Graduación "El Gran Gatsby"

App para controlar la entrada de invitados desde el celular: buscar un nombre,
marcar su ingreso y ver al instante quién llegó y quién falta. Varios porteros a
la vez, sincronizados cada 4 segundos.

Node 20+ **sin dependencias externas**. HTML, CSS y JavaScript puro. Los datos
viven en un solo archivo JSON. El plan completo está en [PLAN.md](PLAN.md).

---

## 1. Qué hace

- Ingreso con una clave compartida (cookie firmada, válida 7 días).
- Lista en orden alfabético, con buscador que ignora tildes, mayúsculas y el
  orden de las palabras: `jose perez` encuentra `José Pérez`.
- Botón **Chequear** por invitado. La fila se pone roja, dice **Ingresó** y
  muestra la hora. No se mueve de su lugar.
- Botón **Deshacer**, con confirmación.
- Contadores de total, ingresaron y faltan. Filtros Todos / Faltan / Ingresaron.
- Si dos porteros chequean a la misma persona, se conserva la primera hora y el
  segundo ve el aviso "ya había ingresado a las …".
- Un chequeo aparece como hecho **solo cuando el servidor lo confirma**.
- Aviso rojo fijo cuando se pierde la conexión.
- **Administrar lista**: se pegan los nombres, uno por línea.

Fuera de esta versión: códigos QR, acompañantes, mesas, modo sin internet y
usuarios individuales.

## 2. Reglas de la lista

- Cargar una lista **reemplaza** la anterior y pide confirmación.
- Los nombres de la lista nueva que ya existían **conservan su chequeo**
  (y su identificador interno).
- Los repetidos se guardan una sola vez y la app informa cuántos eran. La
  comparación ignora tildes y mayúsculas: `Ana María Pérez` y `ana maria perez`
  son la misma persona. Para dos personas distintas con el mismo nombre, agrega
  un distintivo: `Juan Pérez (primo)`.
- Las líneas vacías se descartan. Máximo 2000 nombres, 120 caracteres cada uno.

## 3. Correr en el computador

```bash
cp .env.example .env     # pon tu clave en APP_PASSWORD
node --env-file=.env server.js
```

Abre http://localhost:3000. Sin `APP_PASSWORD` el servidor no arranca (minimo 4 caracteres).

Pruebas de la API (17 casos: sesión, chequeos, persistencia, 500 nombres):

```bash
npm test
```

> En macOS, si `node` falla con `SecItemCopyMatching failed`, corre los comandos
> con `env -u NODE_USE_SYSTEM_CA` delante.

## 4. Desplegar en Railway

1. **New Project** → **Deploy from GitHub repo** → elegir este repositorio.
2. En **Variables**, crear `APP_PASSWORD` con la clave que usarán los porteros.
   Opcional: `EVENT_NAME` para el nombre que se muestra en la pantalla de clave.
3. Agregar un **Volume** al servicio con ruta `/data`. Railway define
   `RAILWAY_VOLUME_MOUNT_PATH` y la app guarda ahí `guests.json`.
4. En ajustes, Healthcheck Path: `/health` (ya viene en `railway.json`).
5. Generar el dominio público en **Networking**.
6. Dejar **una sola réplica**.

Con un volumen, cada redespliegue causa una breve interrupción:
**no hacer cambios el día de la fiesta.**

### Variables de entorno

| Variable | Uso |
|---|---|
| `APP_PASSWORD` | Clave de acceso. Sin ella el servidor no arranca (mínimo 4 caracteres) |
| `EVENT_NAME` | Nombre que aparece en la pantalla de ingreso (por omisión: Jorge Eduardo) |
| `PORT` | La asigna Railway |
| `RAILWAY_VOLUME_MOUNT_PATH` | La asigna Railway al conectar el volumen |
| `DATA_DIR` | Solo para pruebas locales |

## 5. API

| Método y ruta | Función | Requiere sesión |
|---|---|---|
| `POST /api/login` | Validar clave y entregar la cookie de sesión | No |
| `POST /api/logout` | Cerrar sesión | No |
| `GET /api/config` | Nombre del evento | No |
| `GET /api/guests` | Traer la lista (responde `304` si nada cambió) | Sí |
| `PUT /api/guests` | Reemplazar la lista (`{"text":"un nombre por línea"}`) | Sí |
| `POST /api/guests/:id/check` | Marcar ingreso | Sí |
| `POST /api/guests/:id/uncheck` | Deshacer | Sí |
| `GET /health` | Estado del servicio y contadores | No |

Modelo de datos (`guests.json` en el volumen):

```json
{
  "guests": [{ "id": "uuid", "name": "Ana María Pérez", "checkedAt": null }],
  "version": 3,
  "updatedAt": "2026-12-05T23:41:02.118Z"
}
```

`checkedAt` vacío significa pendiente; con fecha y hora, ingresó.

## 6. Seguridad y privacidad

- **La lista real y la clave nunca van al repositorio.** La lista de la fiesta
  vive en `privado/` (ignorado por git) y se carga desde *Administrar lista*;
  la clave se configura en las variables de Railway.
- `.gitignore` cubre `.env`, `data/`, `privado/`, `.claude/` y `node_modules/`.
- Cookie de sesión `HttpOnly`, `SameSite=Strict` y `Secure` cuando la conexión
  es HTTPS (en Railway siempre lo es).
- La clave se compara en tiempo constante y hay límite de intentos fallidos
  (8 por IP cada 15 minutos, con espera en cada fallo).
- Los nombres se muestran como texto, nunca como HTML.
- El archivo se guarda escribiendo un temporal y renombrando, para que un corte
  no deje datos a medias.
- La clave de acceso **también permite administrar la lista**: dársela solo a
  personas de confianza.
- Después de la fiesta: borrar la lista y apagar el servicio.

## 7. Día de la fiesta

- [ ] Lista definitiva cargada el día anterior.
- [ ] Copia impresa como respaldo.
- [ ] Porteros con el enlace y la clave.
- [ ] Celulares cargados y con datos móviles.
- [ ] Una persona responsable de resolver a quienes no aparezcan.
