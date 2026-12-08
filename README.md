# Tu Taller Mecánico — Sistema de Administración Automotriz

Aplicación web full-stack para gestionar un taller mecánico: clientes, vehículos, órdenes de servicio y cotizaciones, tablero Kanban de patio, control de inventarios con descuento transaccional de stock, asignación de mecánicos, evidencias fotográficas, recordatorios de mantenimiento por WhatsApp, generación de PDFs reales y reportes financieros.

## Características principales

- **Buscador omnicanal**: localiza clientes y vehículos por teléfono, nombre, correo, placas, marca o modelo.
- **Expediente digital e historial clínico**: vehículos en filas seleccionables, actualización automática de kilometraje y orden cronológico más reciente arriba.
- **Control visual de patio (Kanban + Vista Lista)**: tablero Drag & Drop (`Cotización`, `En Proceso`, `Completado`), contadores en vivo, semáforo de estancia y vista lista filtrada y paginada en servidor.
- **Órdenes de servicio y cotizaciones**: desglose dinámico de refacciones (de inventario o manuales), recálculo de costos en servidor, asignación de mecánico con autocompletado y aprobación rápida (`Cotización -> En Proceso`).
- **Administración de inventarios**: catálogo con SKU, categoría, precio, alertas de stock bajo/agotado, ajuste atómico de existencias y descuento/devolución transaccional de stock según el estado de cada orden.
- **Evidencia fotográfica**: compresión en cliente, validación por magic bytes en servidor, subida a Cloudinary (o respaldo temporal), limpieza automática de recursos huérfanos al cancelar y visor lightbox.
- **PDFs reales e impresión**: notas de servicio, cotizaciones, historial clínico del vehículo y reportes financieros con el logo y datos del taller.
- **Radar de mantenimiento**: alertas de servicios próximos (15 días) o vencidos (excluyendo cotizaciones y recordatorios ya atendidos) con envío directo por WhatsApp.
- **Reportes financieros y operativos (Admin)**: KPIs, gráfica de tendencia, resumen por estado, productividad por mecánico, órdenes por usuario, top de refacciones y exportación a PDF y Excel (CSV protegido contra inyección de fórmulas).
- **Personalización del taller (Admin)**: nombre, subtítulo, teléfono, dirección, logo y tema por defecto (**Industrial**, **Oscuro**, **Claro**, **Futurista** y **Clásico Windows 95**).
- **Seguridad reforzada**: JWT con revocación inmediata al cambiar contraseña o eliminar usuario, `bcrypt`, `helmet` con **Content Security Policy (CSP)** activa, rate limiting en login solo sobre intentos fallidos, notificaciones Toast y modales accesibles (cierre con `Escape` y contraseña enmascarada al restablecer).

## Arquitectura del proyecto

```text
server.js                     # Punto de entrada y cierre ordenado (SIGTERM/SIGINT)
src/
  app.js                      # Configuración de Express, Helmet CSP, /health y manejo global de errores
  config/env.js               # Carga automática de .env y validación de variables
  db/index.js                 # Adaptador PostgreSQL/SQLite con transacciones reales (withTransaction)
  middleware/                 # auth.js (JWT + revocación + rate limits), upload.js (multer + magic bytes)
  services/                   # inventory.service.js (stock atómico), cloudinary.service.js
  routes/                     # Rutas separadas por dominio (auth, config, clientes, vehiculos, inventario, servicios, reportes)
  utils/validators.js         # Sanitización, fechas, validación de archivos y costos
public/
  index.html                  # Interfaz SPA sin scripts/handlers inline (compatible con CSP)
  style.css                   # Estilos multi-tema (5 temas) + Toasts y modales
  js/                         # Frontend en ES Modules nativos (sin build step)
tests/                        # Pruebas automatizadas con node:test (SQLite temporal aislado)
```

## Instalación local

1. Instala Node.js (v18 o superior) y las dependencias:
   ```bash
   npm install
   ```
2. Crea tu archivo `.env` tomando como base `.env.example` (opcional en local; se carga automáticamente al iniciar y sin `DATABASE_URL` usa SQLite en `taller.db`):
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
| `SECRET_KEY` | **Sí en prod** | Clave JWT aleatoria de mínimo 24 caracteres. |
| `TZ_TALLER` | No | Zona horaria IANA (default `America/Mexico_City`). |
| `WHATSAPP_COUNTRY_CODE` | No | Código de país para enlaces `wa.me` (default `52`). |
| `ADMIN_INITIAL_PASSWORD` | No | Contraseña inicial para `admin` en BD vacía. |
| `DATABASE_URL` | En prod | URL de PostgreSQL. Sin ella usa SQLite local. |
| `CLOUDINARY_CLOUD_NAME` | No | Nombre de cuenta Cloudinary para fotos y logos. |
| `CLOUDINARY_API_KEY` | No | API Key de Cloudinary. |
| `CLOUDINARY_API_SECRET` | No | API Secret de Cloudinary. |

## Despliegue en Render y diagnóstico

1. Configura un Web Service en Render con `npm install` como Build Command y `npm start` como Start Command.
2. Configura `/health` como **Health Check Path** en Render si deseas monitoreo automático de BD.
3. Agrega `NODE_ENV=production`, `SECRET_KEY` (mín. 24 caracteres), `DATABASE_URL` y las credenciales de Cloudinary en **Environment Variables**.
4. Para verificar la configuración DNS/HTTPS del dominio personalizado, ejecuta:
   ```bash
   node verificar-dominio.js
   ```

## Roles del sistema

- **Empleado (`empleado`)**: búsqueda, clientes (alta/edición), vehículos (alta/edición), órdenes/cotizaciones, evidencias, radar de mantenimiento, control de patio, consulta de inventario y cambio de su propia contraseña.
- **Administrador (`admin`)**: todo lo anterior más gestión completa de inventario (alta, edición, ajustes y borrado), eliminación segura de clientes/vehículos/órdenes con devolución de stock, reportes financieros, administración de usuarios (crear, restablecer contraseña y borrar) y personalización del taller/logo.
