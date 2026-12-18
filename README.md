# Reto técnico · Technical Lead · Evolution

Monorepo con la solución de los tres ejercicios:

| # | Ejercicio | Carpeta | Stack |
|---|---|---|---|
| 1 | Servicio traductor de endosos | [`endorse-translator-api/`](endorse-translator-api) | Node 22 · Hapi 21 · TypeScript · TypeORM · PostgreSQL |
| 2 | Servicio de rutas óptimas (grúas) | [`optimal-routes-api/`](optimal-routes-api) | Go 1.24 · `net/http` · Dijkstra multi-origen |
| 1-2 | Frontend común | [`frontend/`](frontend) | React 19 · Vite · TypeScript · React Router |
| 3 | Arquitectura TO-BE préstamos | [`architecture/`](architecture) | draw.io + documento de decisiones |

Transversal: Dockerfiles por servicio, [`docker-compose.yml`](docker-compose.yml), despliegue en **GCP Cloud Run** ([`deploy/gcp/deploy.sh`](deploy/gcp/deploy.sh)), CI en GitHub Actions ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)) y **JWT compartido** entre ambos APIs.

## Demo en línea (GCP Cloud Run)

| Servicio | URL |
|---|---|
| Frontend | https://frontend-nt2yihtsoa-uc.a.run.app |
| API endosos | https://endorse-api-nt2yihtsoa-uc.a.run.app · Swagger: https://endorse-api-nt2yihtsoa-uc.a.run.app/docs |
| API rutas | https://routes-api-nt2yihtsoa-uc.a.run.app (`GET /health`, `POST /api/v1/routes/optimal`) |

Los servicios escalan a cero, así que la primera solicitud puede tardar unos segundos. Las credenciales del cliente (`clientId` / `clientSecret`) se entregan por separado: en la nube el secreto vive en Secret Manager y no se publica en el repositorio.

---

## Ejecución rápida

### Opción A · Docker (todo el stack con PostgreSQL)

```bash
docker compose up --build
```

| Servicio | URL |
|---|---|
| Frontend | http://localhost:8080 (credenciales demo: `evolution-frontend` / `evolution-frontend-secret`) |
| API endosos + Swagger | http://localhost:3000/docs |
| API rutas | http://localhost:8090 |

### Opción B · Sin Docker

```bash
# 1) API endosos (usa SQLite en memoria con las mismas migraciones y seed)
cd endorse-translator-api && npm install && npm run dev        # :3000

# 2) API rutas
cd optimal-routes-api && go run ./cmd/server                   # :8090

# 3) Frontend
cd frontend && npm install && npm run dev                      # :5173
```

### Pruebas

```bash
cd endorse-translator-api && npm test          # 78 tests (unitarios + integración Hapi + BD)
cd optimal-routes-api && go test -cover ./...  # Dijkstra 100 % de cobertura
cd frontend && npm test                        # lógica + componentes (Vitest + Testing Library)
```

---

## Ejercicio 1 · Servicio traductor de endosos

### Endpoints (versionados en `/api/v1`)

| Método | Ruta | Scope JWT | Descripción |
|---|---|---|---|
| POST | `/api/v1/auth/token` | público | Emite un JWT (client credentials). |
| **POST** | **`/api/v1/endorse/translate`** | `endorse:translate` | JSON plano → JSON estructurado para el core. |
| GET | `/api/v1/templates` | `templates:read` | Plantillas vigentes (producto/tipo). |
| GET | `/api/v1/templates/{producto}/{tipoEndoso}` | `templates:read` | Detalle de la plantilla + campos de entrada esperados. |
| POST | `/api/v1/templates` | `templates:write` | Alta de una **nueva versión** de plantilla (nuevo producto/tipo sin desplegar código). |
| GET | `/health` | público | Liveness + chequeo de BD. |
| GET | `/docs` | público | Swagger UI (OpenAPI). |

```bash
TOKEN=$(curl -s -X POST localhost:3000/api/v1/auth/token -H 'content-type: application/json' \
  -d '{"clientId":"evolution-frontend","clientSecret":"evolution-frontend-secret"}' | jq -r .accessToken)

curl -s -X POST localhost:3000/api/v1/endorse/translate -H "authorization: Bearer $TOKEN" \
  -H 'content-type: application/json' -d '{
  "policyNumber":"08200000049","idEnvio":5984,"frecuencia":"Semestral","tipoEndoso":"CambioFrecuencia",
  "producto":"Rumbo","plan":"PlanRumbo","moneda":"Nuevo Sol","usuario":"interface.servicios",
  "fechaSolicitud":"2025-08-27","fechaCliente":"2025-08-27","fechaEfectiva":"2025-09-01"}'
```

La respuesta es **idéntica (contenido y orden de claves)** a la salida del enunciado. Un test de integración lo verifica comparando el JSON serializado. Los headers `X-Template-Id` y `X-Template-Version` indican qué plantilla se aplicó.

### Modelado de BD

```mermaid
erDiagram
    product ||--o{ endorsement_template : "tiene"
    endorsement_type ||--o{ endorsement_template : "tiene"
    endorsement_template ||--|{ template_field : "estructura raíz (orden)"
    endorsement_template ||--o{ template_dynamic_data : "dynamicData (orden, etiqueta)"
    endorsement_template ||--o{ template_applied_event : "eventAppliedEntities (orden)"

    product {
        int id PK
        varchar code UK "Rumbo"
        varchar description
        boolean is_active
    }
    endorsement_type {
        int id PK
        varchar code UK "CambioFrecuencia"
        varchar description
        boolean is_active
    }
    endorsement_template {
        int id PK
        int product_id FK
        int endorsement_type_id FK
        int version "UK(product, type, version)"
        varchar description
        boolean is_active
        timestamp created_at
    }
    template_field {
        int id PK
        int template_id FK
        int position "UK(template, position)"
        varchar target_path "riskUnitEntities[0].plansEntity.description"
        varchar field_kind "VALUE | DYNAMIC_DATA | APPLIED_EVENTS"
        varchar source_field "clave del JSON plano; NULL = constante"
        text default_value "se interpreta según data_type"
        varchar data_type "STRING | NUMBER | BOOLEAN | DATE | JSON"
        boolean is_required
    }
    template_dynamic_data {
        int id PK
        int template_id FK
        int position "UK(template, position)"
        varchar label "etiqueta (UK por plantilla)"
        varchar source_field
        text default_value
        varchar data_type
        boolean is_required
    }
    template_applied_event {
        int id PK
        int template_id FK
        int order_event "UK(template, order_event)"
        varchar description
    }
```

Decisiones:
- **La forma completa del JSON del core vive en BD**, no solo `dynamicData`. `template_field.target_path` describe cada nodo (objetos anidados e índices de arreglo) y `position` define el orden de las claves. Así, si el core cambia su estructura para un producto, se ajusta la plantilla sin tocar código.
- `field_kind` indica qué estrategia produce el valor: un valor simple, la lista `dynamicData` o la lista `eventAppliedEntities`.
- **Valores por defecto y constantes** usan la misma regla. Si `source_field` es `NULL`, el valor es una constante (p. ej. `TES008`). Si el campo no llega, se usa `default_value`. Si es `is_required`, no llega y no tiene default, la API devuelve un error de validación.
- **Versionado de plantillas**: un cambio crea `version + 1` y la anterior queda como histórico auditable. La respuesta indica la versión aplicada.
- Unicidades e índices garantizan la integridad: orden único, etiqueta única por plantilla y búsqueda por `(product, type, is_active)`.
- El esquema se crea con **migraciones TypeORM portables** (PostgreSQL en producción y SQLite en dev/test). El seed (plantillas *Rumbo* y *VidaEntera*) también es una migración versionada.

### Transformación de datos

`TemplateRenderer` recorre `template_field` en orden. Para cada regla, una **estrategia** (`FieldWriter`) produce el valor y `setByPath` lo escribe en la ruta destino, creando objetos y arreglos intermedios. El orden de inserción de JS garantiza el orden de claves del JSON final.

```
JSON plano ─► EndorsementService ─► TemplateRepository (cache TTL) ─► plantilla (dominio)
                     │
                     └─► TemplateRenderer ── por cada template_field (orden) ──►
                            VALUE          → ValueResolver (entrada | default | error)
                            DYNAMIC_DATA   → [{ etiqueta, value }] en orden
                            APPLIED_EVENTS → [{ description, orderEvent }] en orden
                         └─► setByPath("riskUnitEntities[0].plansEntity.description", v)
```

### Extensibilidad: nuevo producto o tipo de endoso sin tocar código

Se agrega con `POST /api/v1/templates` (o una migración de datos). Ejemplo cubierto por un test de integración:

```json
{
  "productCode": "Renta360", "endorsementTypeCode": "CambioMoneda",
  "fields": [
    { "position": 1, "targetPath": "policyNumber", "sourceField": "policyNumber", "isRequired": true },
    { "position": 2, "targetPath": "currency.description", "sourceField": "moneda", "isRequired": true },
    { "position": 3, "targetPath": "eventEntity.description", "defaultValue": "SolicitarEndoso" },
    { "position": 4, "targetPath": "eventEntity.dynamicData", "fieldKind": "DYNAMIC_DATA" },
    { "position": 5, "targetPath": "eventAppliedEntities", "fieldKind": "APPLIED_EVENTS" }
  ],
  "dynamicData": [
    { "position": 1, "label": "MonedaNueva", "sourceField": "moneda", "isRequired": true },
    { "position": 2, "label": "Canal", "defaultValue": "WEB" }
  ],
  "appliedEvents": [{ "orderEvent": 1, "description": "SolicitarEndoso" }]
}
```

Antes de persistir, la plantilla se **valida "en seco"** (`assertWellFormed`): rutas válidas y sin conflictos, defaults interpretables según su tipo y constantes obligatorias con valor. Una plantilla que no se puede construir nunca llega a producción.

### Validaciones y manejo de errores

Todas las respuestas de error usan el mismo formato `{ statusCode, error, message, code, details[] }`.

| HTTP | `code` | Cuándo |
|---|---|---|
| 400 | `INVALID_PAYLOAD` | Falta `producto`/`tipoEndoso` o el JSON no es plano (Joi, todos los errores juntos). |
| 401 | `HTTP_401` / `INVALID_CREDENTIALS` | Token ausente, inválido o expirado, o credenciales incorrectas. |
| 403 | `HTTP_403` | El token no tiene el scope requerido. |
| 404 | `TEMPLATE_NOT_FOUND` | No hay plantilla activa para producto/tipo. |
| 409 | `TEMPLATE_VERSION_CONFLICT` | Dos altas simultáneas de la misma plantilla calcularon la misma versión. El índice único protege los datos y la segunda recibe un conflicto reintentable. |
| **422** | **`ENDORSEMENT_VALIDATION_FAILED`** | Campos **obligatorios faltantes** o **tipo inválido** según la plantilla. `details` lista **todos** los errores con `field`, `target` (destino en el JSON del core) y `reason` (`REQUIRED` / `INVALID_TYPE`). |
| 429 | `TOO_MANY_REQUESTS` | Se superó el límite de intentos por IP en `POST /auth/token` (`AUTH_RATE_LIMIT_PER_MINUTE`, por defecto 10/min). Incluye `Retry-After`. |
| 500 | `TEMPLATE_MISCONFIGURED` | Plantilla inconsistente en BD. Se registra en el log y se devuelve un mensaje genérico. |

### Arquitectura en capas (solo las necesarias)

```
src/
├── routes/v1/         Routes      · definición de rutas, Joi, scopes, Swagger
├── controllers/       Controller  · adapta HTTP ⇄ servicio (sin lógica)
├── services/          Service     · casos de uso + motor de transformación (translation/)
├── entities/          Entity/DTO  · tipos de dominio y errores (independientes del ORM)
├── mappers/           Mapper      · modelo ORM ⇄ entidad de dominio
├── repositories/      Repository  · TypeORM + decorador de caché
├── models/            Model       · entidades TypeORM (tablas)
├── database/          migraciones + seed + DataSource
├── plugins/           JWT, errores, Swagger
├── container.ts       composition root (inyección de dependencias)
└── server.ts
test/                  Test        · unit/ + integration/
```

Las capas **Integration** y **Publisher** no se incluyeron porque el servicio no consume APIs externas ni publica en brokers ("solo las necesarias").

SOLID y patrones aplicados:
- **SRP**: cada capa tiene una responsabilidad.
- **OCP + Strategy**: los `FieldWriter` permiten agregar un tipo de nodo sin modificar el renderer. Hay un test que lo demuestra.
- **DIP**: los servicios dependen de la interfaz `TemplateRepository`.
- **Decorator**: `CachedTemplateRepository`.
- **Composition root**: `container.ts`.

### Seguridad

- JWT HS256 con `@hapi/jwt` como estrategia por defecto. Valida firma, `iss`, `aud`, `exp` y `nbf`, y autoriza **por scope** en cada ruta.
- Las credenciales de cliente se comparan con `timingSafeEqual`.
- En producción el servicio exige `JWT_SECRET` (≥ 32 caracteres) y `AUTH_CLIENTS`. En GCP ambos vienen de **Secret Manager**.
- **Límite de intentos** en `POST /auth/token` por IP (frena la prueba masiva de secretos). Es en memoria y por instancia; en producción la protección principal sería el rate limiting de Cloud Armor.
- CORS restringido al dominio del frontend, headers de seguridad (HSTS, X-Frame-Options, nosniff) y contenedor sin root.
- **Logs estructurados** (una línea JSON con `severity`, que Cloud Logging indexa) para los errores 500, con ruta y método. Nunca incluyen payloads, headers ni tokens.

---

## Ejercicio 2 · Servicio de rutas óptimas (Go)

### API

| Método | Ruta | Scope | Descripción |
|---|---|---|---|
| **POST** | **`/api/v1/routes/optimal`** | `routes:compute` | Base de grúas más cercana y ruta más corta. |
| GET | `/api/v1/graph` | `routes:compute` | Red de Lima configurada en el servidor. |
| GET | `/health` | público | Liveness. |

Request: `{ accidentLocation, depots[], graph? }`. Si se omite `graph`, se usa la red por defecto ([`data/lima-graph.json`](optimal-routes-api/data/lima-graph.json)). Response: `{ fromDepot, to, path[], distance }`.

| HTTP | `code` | Caso |
|---|---|---|
| 400 | `INVALID_REQUEST` | JSON inválido, campos desconocidos, sin ubicación o sin bases. |
| 400 | `INVALID_GRAPH` | Pesos negativos, NaN o infinitos, o grafo demasiado grande. |
| 422 | `UNKNOWN_ACCIDENT_LOCATION` / `UNKNOWN_DEPOT` | El distrito o la base no existe en el grafo. |
| 422 | **`ACCIDENT_UNREACHABLE`** | Ninguna base alcanza el distrito del siniestro (error controlado). |

### Algoritmo

`Graph.NearestSourcePath` implementa **Dijkstra multi-origen**:
- Todas las bases entran al min-heap (`container/heap`) con distancia 0, y el algoritmo **se detiene al extraer el accidente**.
- Es equivalente a correr Dijkstra desde cada base y quedarse con el mínimo, pero en **una sola pasada: O((V+E) log V)**, sin importar el número de bases.
- Los nodos se indexan a enteros y los vecinos se ordenan, de modo que el resultado es **determinista**. Ante empates gana la base listada primero.
- Soporta grafos dirigidos (vías de un sentido), pesos decimales y aristas de peso 0.

Pruebas: casos de tabla (ejemplo del enunciado, multi-salto, empates, sentido único, accidente en una base, inalcanzable) y una **prueba de propiedad contra Bellman-Ford** en 50 grafos pseudoaleatorios. También hay un benchmark: un grafo de 2.000 nodos y 10.000 aristas se resuelve en ≈ 1,9 ms.

### Diseño

```
cmd/server/            composition root + graceful shutdown
internal/graph/        lógica central pura (modelo + Dijkstra), sin dependencias
internal/routing/      caso de uso + GraphProvider (interfaz: archivo, BD, servicio de mapas…)
internal/httpapi/      handlers, router /api/v1, middlewares (JWT, CORS, headers, límite de body, logging, recover)
internal/auth/         validación JWT (golang-jwt/v5)
internal/config/       configuración por variables de entorno
```

**Extensibilidad**: el grafo es un dato, no código. Puede llegar en cada request o desde un `GraphProvider` intercambiable, así que cambiar la red de Lima no toca la lógica central.

**Seguridad**:
- Valida el **mismo JWT** emitido por el API de endosos (HS256, `iss`, `aud`, `exp` y scope `routes:compute`).
- Limita el body a 1 MiB y el grafo a `MAX_GRAPH_NODES` nodos.
- Configura timeouts del servidor HTTP.
- La imagen es *distroless* y corre como `nonroot`.

---

## Frontend (React 19)

- **Login** (client credentials): el token se guarda en `sessionStorage` y la sesión se cierra automáticamente ante un 401.
- **Traductor de endosos**:
  - El formulario se **genera dinámicamente** a partir de la plantilla seleccionada (`expectedInput`), con tipos, obligatorios y defaults.
  - Tiene un modo JSON libre y un botón "cargar ejemplo del reto".
  - Muestra el JSON traducido con resaltado y la versión de plantilla. Los errores 422 se marcan por campo.
- **Rutas óptimas**:
  - Editor del grafo en JSON con validación en vivo, selección de accidente y bases.
  - Puede usar el grafo del ejemplo o la red del servidor.
  - Visualiza el grafo en SVG con la ruta resaltada.
- Configuración en *runtime* (`config.js`, generado por el contenedor a partir de variables de entorno): la misma imagen sirve para cualquier ambiente.
- Estructura: la lógica (`src/api/`, `src/lib/`) es TypeScript puro, sin dependencia de React. La sesión es un store externo consumido con `useSyncExternalStore`, por lo que el cliente HTTP puede cerrar la sesión ante un 401 sin acoplarse a componentes. No usa librerías de estado ni de UI: a esta escala no aportan.
- Accesibilidad: cada error 422 se muestra como texto junto a su campo y se asocia con `aria-invalid` / `aria-describedby` (no solo con color); los controles sin texto visible tienen `aria-label` y los botones de selección indican su estado con `aria-pressed`.
- Pruebas: Vitest para la lógica y Testing Library + `user-event` para los componentes (formulario generado desde la plantilla, tipado del JSON enviado, errores 422 asociados a cada campo, campos libres con `key` estable, protección de rutas y login).

---

## Despliegue en GCP (Cloud Run · capa gratuita)

```bash
export PROJECT_ID=<proyecto> REGION=us-central1
export DATABASE_URL='postgres://…'   # opcional: Postgres gestionado (Cloud SQL, o Neon/Supabase free tier)
./deploy/gcp/deploy.sh
```

El script ejecuta, en orden:
1. Habilita las APIs y crea Artifact Registry.
2. Genera los secretos en **Secret Manager** (`JWT_SECRET`, `AUTH_CLIENTS`, `DATABASE_URL`).
3. Construye las 3 imágenes con Cloud Build.
4. Despliega 3 servicios Cloud Run con escala a cero.
5. Restringe CORS al dominio real del frontend.

> **Nota de costo:** Cloud SQL no tiene capa gratuita. Si no se define `DATABASE_URL`, el API usa SQLite en memoria inicializado por migraciones, lo que basta para una demo: las plantillas seed siempre están disponibles, pero las creadas vía API se pierden al reiniciar la instancia. Para un ambiente real hay que apuntar `DATABASE_URL` a un Postgres gestionado.

**Alternativa PaaS para la seguridad**: poner **API Gateway / Cloud Endpoints** delante de ambos servicios (validación de JWT, cuotas, API keys) y desplegar los servicios con `--no-allow-unauthenticated`. La validación JWT dentro del código se mantiene como defensa en profundidad.

---

## Ejercicio 3 · Arquitectura TO-BE

Ver [`architecture/README.md`](architecture/README.md) y el diagrama [`prestamos-renta-particular-TO-BE.drawio`](architecture/prestamos-renta-particular-TO-BE.drawio).

Resumen:
- Flujo **asíncrono** (`202 Accepted` + Pub/Sub + worker).
- **Idempotency-Key de punta a punta**, con restricciones `UNIQUE` en portal-db y en TAURO (inserción de la key y desembolso en la misma transacción).
- **Consulta de estado antes de reintentar**.
- Backpressure hacia INARI, circuit breaker, DLQ, reconciliador y transactional outbox.
- Seguridad: WAF, OIDC, mínimo privilegio y red privada.
- Costo: implementación incremental. El primer paso (idempotencia en admwr) elimina los duplicados por sí solo.
