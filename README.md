# Entre dos

Cuponera privada para dos personas. Cada integrante puede reconocer gestos con puntos, editar el catálogo y canjear lo que ofrece su pareja. Las pantallas siguen el diseño Tierra, con Inicio, Cupones, Actividades e Historial.

## Desarrollo local

Requisitos para las pruebas completas: Node.js 24 o superior, Java 25 o superior para la versión del emulador de Firestore fijada por Firebase CLI y los navegadores de Playwright.

```sh
npm ci
npx playwright install chromium webkit
npm run test:local
```

El comando inicia Auth y Firestore Standard en loopback para el proyecto ficticio `demo-entre-dos`, ejecuta las pruebas unitarias, de reglas y de navegador, y apaga los emuladores. El flujo de Google se ejecuta mediante el proveedor simulado por el emulador de Auth y las escrituras pasan por las reglas reales de Firestore. Para abrirlo en forma interactiva, usá `npm run emulators` y `npm run dev:emulator` en dos terminales. La app queda disponible en `http://127.0.0.1:15173`.

La prueba de navegador inicia sesión con cuentas ficticias, vincula la pareja por código y usa un catálogo sintético. Para probar manualmente el flujo local, iniciá sesión con Google en dos contextos de navegador separados y usá el código que muestra una de las cuentas.

## Publicación preliminar de Hosting

La publicación estática y la habilitación de datos son pasos independientes. Para mostrar solo el inicio de sesión, conservá Firestore en denegación total.

1. Copiá `.env.example` a `.env.local` y completá las cuatro variables públicas de la app web de Firebase. El proyecto es `puntos-en-pareja` y el dominio de autenticación es `puntos-en-pareja.web.app`.
2. Confirmá el dominio autorizado `puntos-en-pareja.web.app` en Firebase Authentication y la redirección OAuth `https://puntos-en-pareja.web.app/__/auth/handler`. La PWA instalada utiliza redirección y el navegador usa una ventana emergente con redirección de respaldo. [Guía de Firebase para Safari y otros navegadores](https://firebase.google.com/docs/auth/web/redirect-best-practices).
3. Con acceso puntual autorizado, ejecutá `npm run deploy:hosting`. El comando valida la configuración, compila a `dist` y publica exclusivamente Hosting clásico con `--project puntos-en-pareja --only hosting`.

Desde Safari del iPhone, abrí `https://puntos-en-pareja.web.app` y elegí **Agregar a inicio** en el menú Compartir. Si aparece la opción, activá **Abrir como app web**. [Guía de Apple](https://support.apple.com/guide/iphone/open-as-web-app-iphea86e5236/ios).

## Habilitar los datos y vincularse

La publicación de Hosting por sí sola solo muestra la entrada de Google. Con el permiso de publicación de datos, aplicá las reglas y esperá a que finalice la compilación del índice.

```sh
npx firebase deploy --project puntos-en-pareja --only firestore:rules,firestore:indexes
```

1. Cada persona inicia sesión con Google y recibe un código alfanumérico de 128 bits que vence a las 24 horas. El nombre se puede editar dentro de la app.
2. Una persona comparte su código en privado. La otra lo ingresa en **Ingresar código de otra persona**. Ambas tienen que estar sin pareja activa. Compartir el código habilita a quien lo recibe a establecer el vínculo. Generar otro código revoca el anterior.
3. Desde **Historial → Tu cuenta → Desvincular pareja**, cualquiera puede archivar el vínculo con confirmación. Los datos del par quedan congelados e inaccesibles hasta que esas mismas personas vuelvan a vincularse con un código nuevo. Un vínculo con otra persona comienza con saldos en cero y un catálogo e historial independientes.

Las reglas hacen cumplir una sola pareja activa por cuenta. La vinculación consume el código, crea o reactiva el documento canónico de esa pareja y actualiza las dos cuentas en una sola escritura atómica. Cada cuenta tiene un identificador interno aleatorio. El Firebase UID se usa en un documento privado de la propia cuenta. El código solo permite consultar por coincidencia exacta una invitación vigente y devuelve su identificador interno, sin publicar correo ni Firebase UID. Los códigos consumidos, vencidos o reemplazados se conservan para impedir su reutilización.

## Puntos y canjes

- Las reglas exigen que cada alta en `ledger` y el cambio correspondiente en `members/{uid}` formen un solo compromiso atómico. El documento del miembro conserva el saldo entero, el nombre y el ID del último movimiento.
- Las reglas comprueban autor, destinatario, versión y valor del catálogo. El otorgamiento solo suma a la otra persona. El canje solo resta a quien lo solicita y exige saldo suficiente y un cupón que cumple su pareja.
- Cada intento tiene un ID de operación ligado al UID y reutilizable en reintentos. El ledger es inmutable y conserva título, descripción y valor. El estado del canje se registra aparte, de pendiente a confirmado y luego a cumplido, por quien cumple el cupón.
- El modo sin conexión muestra una pantalla informativa. Los datos de la pareja y sus acciones requieren conexión. Firebase Auth administra la sesión del navegador. La autenticación real en Google, la instalación como PWA en un iPhone físico y el índice de Firestore desplegado se comprueban en el sitio publicado.

[Reglas de Firestore para operaciones atómicas](https://firebase.google.com/docs/firestore/manage-data/transactions#data_validation_for_atomic_operations) · [Plan Firebase Spark](https://firebase.google.com/docs/projects/billing/firebase-pricing-plans#spark-pricing-plan)
