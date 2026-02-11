<<<<<<< HEAD
# FitLife_Tracker
=======

# FitLife Tracker — PWA + Backend (all-in-one)

## Local
1) `cd backend && npm install && cd ..`
2) Exporta claves VAPID (o usa valores dummy mientras desarrollas):
   - Genera: `npx web-push generate-vapid-keys`
   - Ejecuta: `VAPID_PUBLIC_KEY=... VAPID_PRIVATE_KEY=... VAPID_SUBJECT=mailto:you@example.com node backend/server.js`
3) Abre `http://localhost:8080` (PWA servida desde el mismo servidor).

## Fly.io
- `fly auth login`
- `fly secrets set VAPID_PUBLIC_KEY=... VAPID_PRIVATE_KEY=... VAPID_SUBJECT=mailto:you@example.com TZ=America/New_York`
- `fly deploy --remote-only`
- Opcional: `fly certs add tu-dominio.com`

## iOS
- Abre la URL en Safari (iOS 16.4+), **Añadir a pantalla de inicio**, abrir la app y en Perfil **Habilitar notificaciones**.
>>>>>>> 8039ff6 (Versión inicial FitLife Tracker PWA + backend)
