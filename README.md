# Entre dos

Cuponera privada para dos personas. El frontend es una PWA en React y TypeScript. Usa Firebase Authentication con Google, Cloud Firestore Standard y Firebase Hosting clásico en Spark.

## Publicación preliminar del frontend

Esta versión permite abrir la PWA e iniciar sesión con Google. Para esta publicación, mantené las reglas de Firestore en denegación total y omití la asignación de miembros. La persona que ingresa verá el aviso de acceso por invitación.

1. Instalá Node.js 24 o superior y ejecutá `npm ci`.
2. Copiá `.env.example` a `.env.local`. Completá las cuatro variables públicas de la app web de Firebase. Usá `puntos-en-pareja` para `VITE_FIREBASE_PROJECT_ID` y `puntos-en-pareja.web.app` para `VITE_FIREBASE_AUTH_DOMAIN`.
3. Confirmá que `puntos-en-pareja.web.app` figure como dominio autorizado en Firebase Authentication y `https://puntos-en-pareja.web.app/__/auth/handler` como redirección autorizada del cliente OAuth de Google. [Guía de Firebase para Safari y otros navegadores](https://firebase.google.com/docs/auth/web/redirect-best-practices).
4. Con acceso puntual autorizado al proyecto, ejecutá `npm run deploy:hosting`. El comando compila y publica el directorio `dist` en Hosting clásico. El alcance es solamente `--only hosting`.

El repositorio guarda código y valores de ejemplo. La configuración web pública vive en el entorno local de quien compila. Las credenciales de publicación se administran fuera del repositorio.
