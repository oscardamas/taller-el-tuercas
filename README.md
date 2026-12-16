# Tu Taller Mecánico — Sistema de Administración Automotriz (v2.5 Multi-Taller Enterprise)

Aplicación web full-stack empresarial **Multi-Taller** diseñada para talleres mecánicos automotrices en entorno de escritorio (PC / laptop): **Panel Maestro de Administración del Sistema (Super-Admin)** para crear, bloquear y eliminar talleres independientes, **asistente guiado de primer acceso (Onboarding)** por taller, aislamiento total de datos por `taller_id`, gestión de clientes y flotillas, parque vehicular con decodificador VIN, agenda de citas, tablero Kanban de control de patio, inventario con descuento atómico de stock, paquetes reutilizables, gastos del taller, pagos parciales, inspecciones digitales multipunto (DVI), radar preventivo y post-servicio, reportes financieros ejecutivos, bitácora de auditoría y respaldo completo en JSON.

## Características principales

- **Arquitectura Multi-Taller con Aislamiento Total**: cada taller opera como una base de datos individual aislada por `taller_id` (clientes, vehículos, órdenes, pagos, gastos, citas, inventario, paquetes, mecánicos, configuración, usuarios, auditoría y respaldos sin posibilidad de cruce).
- **Panel de Administración del Sistema (Super-Admin)**: accesible desde la pantalla principal de login (**Administración del Sistema**) para crear talleres nuevos, bloquear/desbloquear acceso en tiempo real (expulsando sesiones activas al instante), eliminar talleres con toda su información, administrar usuarios por taller y consultar contraseñas vigentes resguardadas con cifrado AES-256-GCM.
- **Asistente de Primer Acceso (Onboarding)**: al iniciar sesión por primera vez en un taller nuevo, un asistente guiado de 3 pasos solicita nombre, eslogan, logo, tema, dirección, datos fiscales, al menos un mecánico y paquetes básicos sugeridos (*Afinación*, *Frenos* y *Diagnóstico*) para operar de inmediato.

- **Buscador omnicanal**: localiza clientes y vehículos por teléfono, nombre, correo, RFC, razón social, contacto de flotilla, placas, VIN, marca o modelo.
- **Agenda de Citas**: alta inteligente que permite buscar y autocompletar clientes existentes (con selector de vehículo) o registrar un cliente nuevo y su vehículo en el mismo flujo; control de estados (*Programada*, *Aprobada*, *Cumplida*, *No llegó*, *Cancelada*), protección contra empalmes de horario por mecánico, reagendado con historial y recordatorio directo por WhatsApp.
- **Control de Patio (Kanban y Lista)**: tablero visual con drag & drop, filtros por mecánico, búsqueda rápida, semáforo de cobro en entregados (*Por pagar* / *Pagado*) y cambio de estado transaccional con descuento/devolución automática de inventario.
- **Modo Flotillas y Datos Fiscales CFDI**: cuentas corporativas con contacto, límite y días de crédito, saldos consistentes por orden, estado de cuenta PDF multi-vehículo y datos fiscales opcionales (RFC, Razón Social, Régimen Fiscal, CP y Uso CFDI).
- **Decodificador automático de VIN**: consulta la API gratuita de NHTSA al capturar un VIN de 17 caracteres para autocompletar Marca, Modelo, Año y Motor.
- **Paquetes de servicio reutilizables ("Canned Jobs")**: plantillas de trabajos frecuentes con refacciones, mano de obra y recordatorios preventivos aplicables en 1 clic (con aviso de stock insuficiente y confirmación contra duplicado accidental).
- **Pagos parciales y corte de caja**: registro transaccional de anticipos y abonos por método de pago (*Efectivo*, *Tarjeta*, *Transferencia*, *Otro*), protección contra sobrecobro y contra órdenes de `$0.00`.
- **Gastos del Taller**: registro de egresos generales o vinculados a una orden/vehículo con categoría, motivo, proveedor, comprobante y exportación a CSV; integrado automáticamente en la Utilidad Neta (Caja) y Utilidad Operativa.
- **Inspección Digital Multipunto (DVI)**: checklist tipo semáforo (🟢 Bien / 🟡 Vigilar / 🔴 Urgente), nivel de combustible, testigos y accesorios recibidos, con PDF y envío por WhatsApp.
- **Radar Preventivo y Post-Servicio + Google Maps**: recordatorios preventivos filtrables por horizonte (30 días, 45 días por defecto, 3 meses, 6 meses o todos) y seguimiento post-servicio con enlace directo para solicitar reseñas en Google Maps.
- **Reportes Financieros y Comisiones (Admin)**: 8 KPIs ejecutivos, composición de ingresos, tendencia diaria/mensual, corte de caja por método de pago, gastos, productividad y comisiones por mecánico, detalle paginado y exportación a PDF y CSV (protegido contra inyección de fórmulas).
- **Auditoría Persistente y Respaldo JSON (Admin)**: bitácora consultable en `audit_logs` de acciones críticas (logins, usuarios, pagos, gastos, eliminaciones, ajustes de stock, configuración) y descarga de respaldo completo de la base de datos en JSON sin hashes de contraseñas.
- **Marca Blanca y Temas Corporativos**: configuración de nombre, subtítulo, dominio (`APP_DOMAIN`), logo y 3 temas profesionales (**Claro**, **Oscuro** y **Gris Oscuro**).
- **Seguridad comercial reforzada**: JWT con revocación inmediata al cambiar contraseña o eliminar usuario, `bcrypt`, `helmet` con **Content Security Policy (CSP)** estricta sin handlers inline, RBAC estricto (`admin` vs `empleado`), protección contra IDOR en Cloudinary, validación real de imágenes por magic bytes y rate limiting diferenciado.
- **Manual Operativo en PDF**: documentación operativa actualizada en [`docs/Manual_Operativo_Sistema_Taller.pdf`](docs/Manual_Operativo_Sistema_Taller.pdf).

## Arquitectura del proyecto

```text
server.js                     # Punto de entrada y cierre ordenado (SIGTERM/SIGINT con timeout)
src/
  app.js                      # Express, Helmet CSP, límites JSON/Base64, /health y manejo de errores
  config/env.js               # Carga automática de .env, marca blanca y validación de secretos
  db/index.js                 # Adaptador PostgreSQL/SQLite serializado con transacciones (withTransaction)
  middleware/                 # auth.js (JWT + RBAC + rate limits), upload.js (multer + magic bytes)
  services/                   # audit.service.js, inventory.service.js, cloudinary.service.js
  routes/                     # Rutas por dominio (auth, admin, config, clientes, vehiculos, citas, gastos, inventario, paquetes, pagos, servicios, reportes)
  utils/validators.js         # Sanitización, fechas reales, teléfonos normalizados y costos
public/
  index.html                  # Interfaz SPA de ancho completo sin scripts/handlers inline
  style.css                   # Diseño corporativo con 3 temas (Claro, Oscuro, Gris Oscuro)
  js/                         # Frontend en ES Modules nativos (sin build step)
docs/
  Manual_Operativo_Sistema_Taller.pdf  # Manual operativo completo del sistema
tests/                        # Pruebas automatizadas con node:test (SQLite temporal aislado)
```

## Instalación local

1. Instala Node.js (v18 o superior) y las dependencias:
   ```bash
   npm install
   ```
2. Crea tu archivo `.env` tomando como base `.env.example` (opcional en local; sin `DATABASE_URL` usa SQLite en `taller.db`):
   ```bash
   cp .env.example .env
   ```
3. Inicia el servidor:
   ```bash
   npm start
   ```
4. Ejecuta las pruebas automatizadas (usan una BD SQLite temporal aislada, sin tocar `taller.db`):
   ```bash
   npm test
   ```
5. Abre `http://localhost:3000`.
   - Si la base de datos está vacía, se crea el usuario inicial `admin` (usando `ADMIN_INITIAL_PASSWORD` si está definida; en producción sin esa variable genera una contraseña aleatoria segura en los logs). **Cambia la contraseña inmediatamente** desde el botón `🔑 Contraseña`.

## Variables de entorno

Consulta [`.env.example`](.env.example) para ver todas las variables soportadas:

| Variable | Requerida | Descripción |
| :--- | :--- | :--- |
| `PORT` | No | Puerto HTTP (default `3000`). |
| `NODE_ENV` | En prod | Usar `production` en servidor productivo. |
| `TRUST_PROXY_HOPS` | No | Saltos de proxy confiables para rate limiting (default `1`). |
| `SECRET_KEY` | **Sí en prod** | Clave JWT aleatoria de mínimo 24 caracteres. |
| `TZ_TALLER` | No | Zona horaria IANA (default `America/Mexico_City`). |
| `WHATSAPP_COUNTRY_CODE` | No | Código de país para enlaces `wa.me` (default `52`). |
| `APP_DOMAIN` | No | Dominio de marca blanca mostrado en login y subtítulo default. |
| `APP_BRAND_NAME` | No | Nombre comercial por defecto en instalaciones nuevas. |
| `APP_FOOTER_TEXT` | No | Texto institucional por defecto del subtítulo. |
| `CLOUDINARY_FOLDER_PREFIX` | No | Prefijo de carpeta en Cloudinary para aislar evidencias y logos por cliente. |
| `ADMIN_INITIAL_PASSWORD` | No | Contraseña inicial para `admin` en BD vacía. |
| `DATABASE_URL` | En prod | URL de PostgreSQL. Sin ella usa SQLite local. |
| `CLOUDINARY_CLOUD_NAME` | No | Nombre de cuenta Cloudinary para fotos y logos. |
| `CLOUDINARY_API_KEY` | No | API Key de Cloudinary. |
| `CLOUDINARY_API_SECRET` | No | API Secret de Cloudinary. |

## Despliegue en Render y diagnóstico

1. Configura un Web Service en Render con `npm install --omit=dev` (o `npm install`) como Build Command y `npm start` como Start Command.
2. Configura `/health` como **Health Check Path** en Render.
3. Agrega `NODE_ENV=production`, `SECRET_KEY` (mín. 24 caracteres), `DATABASE_URL` y las credenciales de Cloudinary en **Environment Variables**.
4. Para verificar DNS/HTTPS de cualquier dominio personalizado:
   ```bash
   node verificar-dominio.js tu-dominio.com
   ```

## Roles del sistema

- **Super-Administrador (`superadmin`)**: acceso exclusivo a **Administración del Sistema** para crear, editar, bloquear/desbloquear y eliminar talleres, gestionar usuarios de cada taller, visualizar contraseñas vigentes para soporte y consultar la bitácora global.
- **Administrador del Taller (`admin`)**: control total dentro de su taller aislado (`taller_id`), incluyendo asistente de configuración inicial, configuración del taller/logo/datos fiscales/mecánicos, creación de asistentes, gestión de flotillas, inventario, paquetes, reportes financieros, auditoría y respaldo JSON de su taller.
- **Asistente / Operador (`empleado`)**: operación diaria dentro de su taller aislado (búsqueda, clientes particulares, vehículos, agenda de citas, órdenes activas con precios de inventario, pagos/abonos, gastos propios, radar y control de patio).
