# Premium: prueba de 7 días, plan mensual y plan anual

Plan del modelo de pago de Bible AI Honduras y el primer paso técnico. Parte del
freemium que ya está en master (#274, `docs/monetizacion.md`): no lo reemplaza,
lo extiende. "Premium" y "Pro" son lo mismo; en la app y en el código se llama
**Pro**.

Estado: **plan**. En código solo existe el paso 1 (flag `is_premium` y una
función bloqueada en el servidor). La prueba de 7 días y el plan anual no están
implementados, ni configurados en ninguna tienda. Nada de esto cambia
producción: `EXPO_PUBLIC_PAYMENTS_MODE` sigue como está.

---

## 1. Qué queda gratis y qué es premium

Hoy el límite diario vive en `convex/quotaLimits.ts` y lo aplica
`convex/quotas.ts` (regla dura #3). Se mantiene: premium = **sin límite diario
en lo que cuesta IA + las funciones que solo existen con Pro**.

| Función | Gratis | Premium | Fuente |
| --- | --- | --- | --- |
| Biblia (lector, versiones, offline, separadores, planes de lectura) | Sin límite | Sin límite | No cuesta IA; `rag/verses.ts` |
| Devocional diario, historias en texto, memorizar, oraciones, amigos, grupos | Sin límite | Sin límite | No cuesta IA |
| Preguntar (Q&A con RAG) | 5 por día | Sin límite | `QUOTA_LIMITS.qa` |
| Voces (personajes) | 10 mensajes por día | Sin límite | `QUOTA_LIMITS.voices` |
| Sentir | 3 por día | Sin límite | `QUOTA_LIMITS.feelings` |
| Historias ilustradas | 1 por día | Sin límite | `QUOTA_LIMITS.stories` |
| Fondos con IA ("Crear imagen") | 3 por día | Sin límite | `QUOTA_LIMITS.verseImage` |
| **Preparar para mi grupo** (#188) | No | Sí | `premium.ts` → `PREMIUM_FEATURES` |

Reglas que no cambian:

- La Biblia y el devocional nunca se cobran. Es lo que sostiene la app para
  quien no paga y lo que la tienda revisa como "edición gratuita".
- Pro sigue contando su uso (métricas), sin tope.
- Si un número cambia, cambia en `quotaLimits.ts` y nada más.

Propuesta (no decidida): mantener los límites actuales al lanzar el cobro y
moverlos solo con datos de `quota.limit_hit` y `pro.conversion_after_limit`
(`npx convex run monetization:report`).

## 2. Dónde va el paywall

Ya existe `app/paywall.tsx` y no se duplica. Solo aparece si el binario tiene
`EXPO_PUBLIC_PAYMENTS_MODE` en `test` o `revenuecat`; en `off` redirige a
Ajustes y las entradas a Pro se esconden.

Entradas que ya existen:

1. **Al llegar al límite** (`src/components/LimitReached.tsx`): "Seguir sin
   límite con Pro". Es la principal y la que mide `pro.conversion_after_limit`.
2. **Historias ilustradas** (`app/(tabs)/historias.tsx`) después de la muestra.
3. **Preparar para mi grupo** (`app/leer/guia.tsx`): tarjeta "Ver Pro".
4. **Ajustes** (`app/ajustes.tsx`).

Cuando existan la prueba y el anual, el mismo paywall muestra dos opciones
(mensual y anual) y el texto de la prueba. No se agregan paywalls en el
onboarding ni al abrir la app: el valor se ve primero y el paywall aparece
cuando la persona ya usó la función.

El diseño de la pantalla con dos planes **no está en el prototipo**. Por la
regla dura #1, se decide primero en Claude Design y se re-exporta a `design/`
antes de tocar `app/paywall.tsx`.

## 3. Cómo se guarda la suscripción por usuario

Ya existe y se reutiliza: Convex es la única fuente de verdad.

- Tabla `entitlements` (`convex/schema.ts`): una fila por usuario con `isPro`,
  `expiresAt`, `source` (`revenuecat_webhook` · `beta_manual` · `test_mode`),
  `updatedAt` y `firstProAt`.
- La escribe el webhook de RevenueCat (`POST /revenuecat` →
  `entitlements.upsertFromWebhook`), la beta manual (`grantProForBeta`) o el
  modo de prueba (`grantTestPro`). El `app_user_id` de RevenueCat es el Clerk
  `identity.subject`.
- La app lee `entitlements.mine`; nunca decide Pro desde el SDK de RevenueCat.

**Flag `is_premium`** (nuevo, paso 1): no es una columna nueva. Es
`premium.isPremium(ctx, userId)` = fila de `entitlements` con `isPro` y sin
vencer (`entitlementIsActive`). La usan las cuotas (`quotas.ts`) y las
funciones premium (`premium.checkFeature`), así un Pro comprado, de cortesía o
de prueba desbloquea exactamente lo mismo.

Lo que falta para prueba y anual (pendiente, no implementado):

- Guardar `productId` (`pro_monthly` / `pro_annual`) y `periodType` (`TRIAL` /
  `NORMAL`) que manda el webhook. Hoy no se guardan, y por eso
  `pro.new`/`firstProAt` contarían el inicio de una prueba como conversión.
- Separar en métricas: pruebas iniciadas, pruebas convertidas, mensuales y
  anuales.
- Al borrar la cuenta (`users.ts`) se borra la fila, pero **la suscripción de la
  tienda no se cancela**: la persona la cancela en la tienda. Ya está avisado
  en el flujo de borrado; con prueba gratis hay que repetirlo en el paywall.

## 4. Proveedor de pagos

### Lo que ya hay

RevenueCat (`react-native-purchases`, `src/lib/revenuecat.ts`) sobre App Store
y Google Play, con webhook a Convex. Contrato estable en
`docs/revenuecat-sandbox.md`: entitlement `pro`, offering `default`, paquete
mensual `pro_monthly`.

### Las reglas de las tiendas deciden casi todo

- **App Store (guía 3.1.1)**: una suscripción que desbloquea funciones dentro
  de la app tiene que venderse con compra dentro de la app (StoreKit). Los
  links a pagos externos solo están permitidos en algunos storefronts (EE. UU.,
  y con entitlement especial en otros mercados); **Honduras no es uno de
  ellos**. Encender cobros en un binario revisado como gratis rompe la 2.5.2
  (ver `docs/monetizacion.md`).
- **Google Play (Pagos)**: los bienes digitales se cobran con Google Play
  Billing. Los programas de facturación alternativa existen solo en algunos
  países; **verificar si Honduras está antes de asumirlo** (a la fecha de este
  plan no lo vemos en la lista).
- Comisión: 15 % con el App Store Small Business Program (hay que inscribirse)
  y 15 % en suscripciones de Google Play. Verificar las condiciones vigentes al
  publicar.

### Comparación

| Opción | iOS / Android | Cobrar desde Honduras | Encaja con lo que hay |
| --- | --- | --- | --- |
| **RevenueCat + App Store / Google Play** (actual) | Sí, es lo que piden las tiendas | Paga Apple/Google a la cuenta bancaria del desarrollador; no necesita procesador local | Ya integrado: webhook, `entitlements`, paywall, métricas |
| StoreKit / Play Billing directo, sin RevenueCat | Sí | Igual que arriba | Habría que reescribir validación de recibos y el webhook; sin ganancia |
| Stripe / RevenueCat Web Billing | No dentro de la app (3.1.1) | Stripe no abre cuentas con sede en Honduras | No |
| Paddle / Lemon Squeezy (merchant of record) | No dentro de la app | Aceptan vendedores de más países | Solo para una futura venta web (Vercel); requeriría otro webhook a `entitlements` |
| Pasarela local (tarjeta / transferencia) | No dentro de la app | Sí | Solo web; manual; no recomendado en v1 |

**Recomendación**: quedarse con RevenueCat + App Store / Google Play. Es lo
único permitido para la app móvil, ya está integrado y Apple/Google pagan al
desarrollador sin procesador local. RevenueCat es gratis hasta cierto ingreso
mensual (verificar su plan vigente). Venta web: fuera de v1.

Pendiente de Luis: confirmar que la cuenta de desarrollador de Apple y el
perfil de pagos de Google Play aceptan la cuenta bancaria y los datos fiscales
de Honduras (y si conviene persona natural o empresa), antes de crear
productos.

## 5. Prueba de 7 días, plan mensual y plan anual

| Plan | Producto | Precio | Estado |
| --- | --- | --- | --- |
| Mensual | `pro_monthly` | **US$2.99/mes** | En el repo (`PRO_MONTHLY_PRICE_USD`, `docs/monetizacion.md`) |
| Anual | `pro_annual` | **Propuesta: US$24.99/año** (~30 % menos que 12 × 2.99 = 35.88) | Propuesta, sin decidir |
| Prueba gratis | Oferta introductoria sobre mensual y anual | 7 días, luego se cobra el plan elegido | Propuesta de este plan; hoy `docs/revenuecat-sandbox.md` dice "Trial: ninguno en v1" |

Cómo se configuraría (no se hace en este paso):

1. **App Store Connect**: `pro_annual` en el **mismo grupo de suscripción** que
   `pro_monthly` (así la persona cambia de plan y no paga dos). Oferta
   introductoria "Prueba gratis, 1 semana" en los dos. Apple da una sola prueba
   por grupo por Apple ID.
2. **Google Play**: suscripción con plan base mensual y plan base anual, y una
   oferta de prueba gratis de 7 días con elegibilidad "nunca tuvo esta
   suscripción".
3. **RevenueCat**: adjuntar `pro_annual` al entitlement `pro` y agregar el
   paquete Annual (`$rc_annual`) al offering `default`.
4. **Convex**: el webhook ya maneja la prueba sin cambios — una prueba llega
   como `INITIAL_PURCHASE` con el entitlement `pro` y `expiration_at_ms` al
   final de los 7 días, así que `is_premium` queda verdadero hasta esa fecha;
   la conversión llega como `RENEWAL`; cancelar durante la prueba llega como
   `CANCELLATION` (sigue Pro hasta vencer) y luego `EXPIRATION`. Falta guardar
   `period_type` y `product_id` (sección 3).
5. **App**: `src/lib/revenuecat.ts` hoy solo lee `offerings.current.monthly`;
   habría que leer también `annual` y mostrar el texto de la prueba que entrega
   la tienda (precio localizado, nunca escrito en la app — guía 3.1.2).
6. **Copy del paywall**: decir claro cuándo se cobra, cuánto, que se renueva
   solo y cómo cancelar (requisito de las dos tiendas para pruebas gratis).

## Paso 1 (este cambio)

- `convex/premium.ts`: `isPremium(ctx, userId)` (el flag), `PREMIUM_FEATURES`
  y `checkFeature`, el bloqueo del servidor.
- `quotas.ts` usa el mismo `isPremium` para "Pro no tiene límite".
- La función bloqueada es **Preparar para mi grupo** (`qa.prepareGroupGuide`):
  `checkFeature({ feature: "groupGuide" })` corre antes de tocar la cuota o a
  cualquier proveedor; si es falso devuelve `pro_required` (lo que la app ya
  entiende).

**Por qué esa función**: es la que menos cambia a quien no paga. Ya era Pro
desde #188 y su entrada en el lector solo aparece con pagos encendidos, así que
en la edición gratuita actual ningún usuario gratis la ve ni la pierde. El
cambio solo mueve la decisión al flag único. Bloquear cualquier otra (por
ejemplo una de las 5 con límite diario) le quitaría algo a usuarios gratis hoy.

Tests: `convex/premium.test.ts` (flag falso, verdadero, vencido, sin sesión;
bloqueo y permiso) y `convex/rag/groupGuide.test.ts` (la acción completa con
cuenta gratis, Pro y Pro vencido).

## Decisiones pendientes de Luis

1. Confirmar la prueba de 7 días (contradice "Trial: ninguno en v1" de
   `docs/revenuecat-sandbox.md`) y si aplica a mensual, anual o los dos.
2. Precio del anual (la propuesta es US$24.99).
3. Cuenta bancaria y fiscal de Honduras en Apple y Google; inscribirse al Small
   Business Program de Apple.
4. Diseño del paywall con dos planes en Claude Design (regla dura #1).
5. Si las funciones premium nuevas (más allá de "sin límite") entran en v1 o
   se deja Pro solo como "sin límite".
