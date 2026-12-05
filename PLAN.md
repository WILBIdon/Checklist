# Plan: Checklist de ingreso "Graduación Gran Gatsby"

## 1. Objetivo

Aplicación web para controlar la entrada de invitados desde el celular: buscar un nombre, marcar su ingreso y ver al instante quién llegó y quién falta.

## 2. Datos por confirmar

| Dato | Valor |
|---|---|
| Nombre del graduado | [PENDIENTE] |
| Fecha y hora | [PENDIENTE] |
| Número aproximado de invitados | [PENDIENTE] |
| Número de porteros | Supuesto: varios |
| Acompañantes | Supuesto: cada nombre es una persona |
| Internet en la entrada | Supuesto: sí hay (obligatorio con este diseño) |

## 3. Funciones (versión 1)

1. Ingreso con clave compartida.
2. Lista de invitados en orden alfabético por nombre completo.
3. Buscador que filtra mientras se escribe, sin importar tildes, mayúsculas ni el orden de las palabras.
4. Botón **Chequear** por invitado.
5. Al chequear: la fila cambia a rojo, el texto se atenúa, dice **Ingresó** y muestra la hora. Permanece en su lugar en la lista.
6. Botón **Deshacer**, con confirmación.
7. Contadores: total, ingresados y pendientes.
8. Filtros: Todos, Pendientes, Ingresados.
9. Sincronización entre celulares cada 4 segundos.
10. Cargar la lista pegando un nombre por línea.
11. Aviso visible cuando se pierde la conexión.

**Fuera de la versión 1:** códigos QR, acompañantes, mesas, modo sin internet, usuarios individuales.

## 4. Reglas

- Dos porteros chequean a la misma persona: se conserva la primera hora y se avisa "ya había ingresado".
- Un chequeo solo aparece como hecho cuando el servidor lo confirma.
- Al volver a cargar la lista, se conservan los chequeos de los nombres que se mantienen.
- Cargar una lista reemplaza la anterior y pide confirmación.
- Los nombres repetidos exactos se guardan una sola vez y se informa cuántos fueron. Para dos personas con el mismo nombre, agregar un distintivo: "Juan Pérez (primo)".
- La búsqueda sin resultados muestra "No está en la lista".

## 5. Diseño

Estilo art déco inspirado en los años 20, claro y sobrio. No usar logos, afiches ni imágenes de las películas.

### Colores

| Uso | Color |
|---|---|
| Fondo | `#0B0B0B` |
| Tarjetas | `#161616` |
| Dorado (títulos, líneas) | `#D4AF37` |
| Texto principal | `#F5EFE0` |
| Pendiente (verde) | `#2E9E5B` |
| Ingresó (rojo) | `#B3363B` |
| Texto atenuado | `#9A948A` |

### Tipografía y adornos

- Título: serif elegante del sistema (Georgia o similar), en mayúsculas y espaciada.
- Nombres: sans serif del sistema, mínimo 17 px.
- Líneas doradas finas y un adorno geométrico en el encabezado, hechos con CSS.
- Sin fuentes ni imágenes externas, para que abra rápido.

### Pantallas

**Ingreso**

- Título "El Gran Gatsby · Graduación de [nombre]".
- Campo de clave y botón **Entrar**.

**Lista**

- Arriba, fijo: título, contadores, buscador y filtros.
- Debajo: filas con nombre, estado y botón.
- Al final: opción **Administrar lista**.

**Administrar lista**

- Cuadro para pegar los nombres y botón **Guardar lista**.

### Móvil

- Diseñar primero para 360 px de ancho.
- Botones de mínimo 48 px de alto.
- El texto del buscador de 16 px o más, para evitar el zoom automático en iPhone.
- Nombres largos en dos líneas, sin cortarse.
- El estado se indica con color **y** texto (para personas con daltonismo).

## 6. Tecnología

- **Servidor:** Node.js 20 o superior, sin dependencias externas.
- **Interfaz:** HTML, CSS y JavaScript puro.
- **Datos:** un archivo JSON en un volumen de Railway.

### Estructura

```
checklist-gatsby/
├── server.js
├── public/
│   ├── index.html
│   ├── styles.css
│   └── app.js
├── test/
│   └── api.test.js
├── package.json
├── .env.example
├── .gitignore
├── PLAN.md
└── README.md
```

### Modelo de datos

```json
{
  "guests": [
    { "id": "uuid", "name": "Ana María Pérez", "checkedAt": null }
  ]
}
```

`checkedAt` vacío significa pendiente; con fecha y hora, ingresó.

### API

| Método y ruta | Función | Requiere sesión |
|---|---|---|
| `POST /api/login` | Validar clave | No |
| `GET /api/guests` | Traer la lista | Sí |
| `PUT /api/guests` | Reemplazar la lista | Sí |
| `POST /api/guests/:id/check` | Marcar ingreso | Sí |
| `POST /api/guests/:id/uncheck` | Deshacer | Sí |
| `GET /health` | Estado del servicio | No |

### Variables de entorno

| Variable | Uso |
|---|---|
| `APP_PASSWORD` | Clave de acceso. Sin ella el servidor no arranca |
| `PORT` | La asigna Railway |
| `RAILWAY_VOLUME_MOUNT_PATH` | La asigna Railway al conectar el volumen |
| `DATA_DIR` | Solo para pruebas locales |

## 7. Seguridad y privacidad

- Repositorio **privado**.
- Nunca subir la lista real ni la clave a GitHub.
- `.gitignore`: `.env`, `data/`, `node_modules/`.
- Clave larga, por ejemplo una frase de 4 palabras.
- Sesión en cookie `HttpOnly`, `Secure` y `SameSite=Strict`.
- Límite de intentos fallidos de clave.
- Mostrar los nombres como texto, nunca como HTML.
- Guardar el archivo de forma segura (escribir uno temporal y luego renombrar).
- Borrar la lista y apagar el servicio después de la fiesta.

La clave de acceso también permite administrar la lista, así que solo deben tenerla personas de confianza.

## 8. Paso a paso

### Paso 1: Crear el repositorio en GitHub

1. En GitHub, botón **New repository**.
2. Nombre: `checklist-gatsby`.
3. Visibilidad: **Private**.
4. Marcar **Add a README**.
5. **Create repository**.
6. Subir este archivo con el nombre `PLAN.md`.

### Paso 2: Crear el código

Instrucción para entregar a la IA que programe:

> Lee PLAN.md y construye la versión 1 completa, respetando la estructura, la API, el diseño y las reglas de seguridad. Usa solo nombres ficticios. Incluye pruebas de la API y un README. Prueba la interfaz en 360 px de ancho antes de entregar.

### Paso 3: Desplegar en Railway

1. **New Project** → **Deploy from GitHub repo** → elegir `checklist-gatsby`.
2. En **Variables**, crear `APP_PASSWORD`.
3. Agregar un **Volume** al servicio, con ruta `/data`.
4. En ajustes, poner la ruta de verificación (Healthcheck Path): `/health`.
5. Generar el dominio público en la sección de red (Networking).
6. Dejar **una sola réplica**.

Notas:

- Con un volumen, cada redespliegue causa una breve interrupción. No hacer cambios el día de la fiesta.
- Revisar el plan y el costo de Railway antes de la fecha.

### Paso 4: Cargar y probar

Primero probar con nombres ficticios; después cargar la lista real desde **Administrar lista**.

## 9. Pruebas de aceptación

- [ ] Sin clave no se puede ver la lista.
- [ ] "jose perez" encuentra "José Pérez".
- [ ] Chequear cambia color, texto y contadores.
- [ ] Deshacer funciona.
- [ ] Un chequeo en un celular aparece en otro en menos de 10 segundos.
- [ ] Las marcas siguen después de reiniciar el servicio en Railway.
- [ ] Se ve bien en Android y iPhone.
- [ ] Responde rápido con 500 nombres.
- [ ] Sin internet, avisa y no marca en falso.

## 10. Día de la fiesta

- [ ] Lista definitiva cargada el día anterior.
- [ ] Copia impresa como respaldo.
- [ ] Porteros con el enlace y la clave.
- [ ] Celulares cargados y con datos móviles.
- [ ] Una persona responsable de resolver a quienes no aparezcan.
