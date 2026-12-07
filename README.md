# Tu Taller Mecánico — Sistema de Administración Automotriz

Aplicación web full-stack para gestionar un taller mecánico: clientes, vehículos, órdenes de servicio y cotizaciones, asignación de mecánicos, evidencias fotográficas, recordatorios de mantenimiento por WhatsApp, generación de PDFs reales y reportes financieros.

## Características principales

- **Buscador omnicanal**: localiza clientes y vehículos por teléfono, nombre, correo, placas, marca o modelo.
- **Expediente digital e historial clínico**: vehículos en filas seleccionables, actualización automática de kilometraje y orden cronológico más reciente arriba.
- **Órdenes de servicio y cotizaciones**: desglose dinámico de refacciones, mano de obra, asignación de mecánico con autocompletado y aprobación rápida (`Cotización -> En Proceso`).
- **Evidencia fotográfica**: compresión en cliente, subida a Cloudinary (o respaldo temporal) y visor lightbox.
- **PDFs reales e impresión**: notas de servicio, cotizaciones, historial clínico del vehículo y reportes financieros con el logo y datos del taller.
- **Radar de mantenimiento**: alertas de servicios próximos (15 días) o vencidos con envío directo por WhatsApp.
- **Reportes financieros y operativos (Admin)**: KPIs, resumen por estado, productividad por mecánico, órdenes por usuario, top de refacciones y exportación a PDF y Excel (CSV).
- **Personalización del taller (Admin)**: configuración dinámica de nombre, subtítulo, teléfono, dirección, logo y tema por defecto (Industrial, Oscuro, Claro y Futurista).
- **Seguridad**: JWT, contraseñas con `bcrypt`, cambio y restablecimiento de contraseñas, rate limiting en login, `helmet` y validación de URLs/archivos.

## Stack tecnológico

- **Backend**: Node.js, Express, `pg` (PostgreSQL), `sqlite3` (desarrollo local), `bcrypt`, `jsonwebtoken`, `helmet`, `express-rate-limit`, `multer`, `cloudinary`.
- **Frontend**: HTML5, CSS3 (multi-tema con CSS Custom Properties), Vanilla JavaScript y `jsPDF` + `jsPDF-AutoTable`.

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
4. Abre `http://localhost:3000`.
   - Si la base de datos está vacía, se crea el usuario inicial `admin` (usando `ADMIN_INITIAL_PASSWORD` si está definida, o la clave temporal por defecto). **Cambia la contraseña inmediatamente** desde el botón `🔑 Contraseña`.

## Variables de entorno

Consulta [`.env.example`](.env.example) para ver todas las variables soportadas:

| Variable | Requerida | Descripción |
| :--- | :--- | :--- |
| `PORT` | No | Puerto HTTP (default `3000`). |
| `NODE_ENV` | En prod | Usar `production` en servidor productivo. |
| `SECRET_KEY` | **Sí en prod** | Clave JWT aleatoria de mínimo 24 caracteres. |
| `TZ_TALLER` | No | Zona horaria IANA (default `America/Mexico_City`). |
| `ADMIN_INITIAL_PASSWORD` | No | Contraseña inicial para `admin` en BD vacía. |
| `DATABASE_URL` | En prod | URL de PostgreSQL. Sin ella usa SQLite local. |
| `CLOUDINARY_CLOUD_NAME` | No | Nombre de cuenta Cloudinary para fotos y logos. |
| `CLOUDINARY_API_KEY` | No | API Key de Cloudinary. |
| `CLOUDINARY_API_SECRET` | No | API Secret de Cloudinary. |

## Despliegue en Render y diagnóstico de dominio

1. Configura un Web Service en Render con `npm install` como Build Command y `npm start` como Start Command.
2. Agrega `NODE_ENV=production`, `SECRET_KEY` (mín. 24 caracteres), `DATABASE_URL` y las credenciales de Cloudinary en **Environment Variables**.
3. Para verificar la configuración DNS/HTTPS del dominio personalizado, ejecuta:
   ```bash
   node verificar-dominio.js
   ```

## Roles del sistema

- **Empleado (`empleado`)**: búsqueda, clientes, vehículos, órdenes/cotizaciones, evidencias, radar de mantenimiento, control de patio y cambio de su propia contraseña.
- **Administrador (`admin`)**: todo lo anterior más reportes financieros, administración de usuarios (crear, restablecer contraseña y borrar) y personalización del taller/logo.
