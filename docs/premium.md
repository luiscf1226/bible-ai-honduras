# Premium: prueba de 7 días, plan mensual y plan anual

Plan del modelo de pago de Bible AI Honduras y el primer paso técnico. Parte del
freemium que ya está en master (#274, `docs/monetizacion.md`): no lo reemplaza,
lo extiende. "Premium" y "Pro" son lo mismo; en la app y en el código se llama
**Pro**.

Estado: **decidido por Luis** (prueba de 7 días: sí; mensual US$2.99 y anual
US$24.99; Pro tendrá funciones exclusivas). En código: flag `is_premium`,
bloqueo de servidor de funciones exclusivas, webhook que distingue prueba de
conversión, app que lee los dos planes y paywall de dos planes. **Nada está
configurado en ninguna tienda** y nada de esto cambia producción:
`EXPO_PUBLIC_PAYMENTS_MODE` sigue como está, así que la edición gratuita no ve
el paywall.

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

Una prueba gratis vigente desbloquea todo lo de la columna "Premium", igual que
un plan pagado.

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

El paywall muestra dos tarjetas, **Mensual** y **Anual**; el anual va marcado
"El que más ahorra · N % menos" (el % sale de los precios de la tienda) y
arranca elegido. Con prueba disponible, cada tarjeta dice "Primeros 7 días
gratis" y el botón "Probar 7 días gratis"; sin prueba (la cuenta ya la usó),
"Empezar con Pro". Debajo, el texto que piden las tiendas
(`paywallRenewalTerms`): cuánto, cuándo es el primer cobro, que se renueva
sola y dónde se cancela en iPhone y en Android. No se agregan paywalls en el
onboarding ni al abrir la app.

**Pendiente de diseño (regla dura #1)**: el prototipo tiene una sola tarjeta de
precio. Las dos tarjetas reutilizan esa tarjeta y sus tokens
(`tokens.paywall.*`), sin colores, tamaños ni radios nuevos, pero el diseño
tiene que salir de Claude Design y re-exportarse a `design/`. Mientras tanto
el paywall solo existe en los modos `test` y `revenuecat`.

## 3. Cómo se guarda la suscripción por usuario

Ya existe y se reutiliza: Convex es la única fuente de verdad.

- Tabla `entitlements` (`convex/schema.ts`): una fila por usuario con `isPro`,
  `expiresAt`, `source` (`revenuecat_webhook` · `beta_manual` · `test_mode`),
  `updatedAt`, `firstProAt` (primer cobro real), y del webhook `periodType`,
  `productId`, `trialStartedAt` y `trialConvertedAt`.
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

Prueba y conversión (`entitlements.conversionFields`):

- Una prueba (`period_type: TRIAL`) da Pro hasta `expiration_at_ms` y fija
  `trialStartedAt`, pero **no** `firstProAt`: no es una conversión.
- La conversión se registra en el primer cobro real: la `RENEWAL` que cierra
  la prueba (`is_trial_conversion`) o una compra `NORMAL` sin prueba. Ahí se
  fija `firstProAt` y, si venía de una prueba, `trialConvertedAt`.
- Métricas (`monetization:report` y el dashboard de admin): `trial.start` y
  `trial.converted` por día; `pro.active`, `pro.new`, `pro.conversion` y
  `pro.conversion_after_limit` cuentan solo Pro pagado.
- Falta (no pedido aún): métricas por plan (mensual vs. anual) con
  `productId`.
- Al borrar la cuenta (`users.ts`) se borra la fila, pero **la suscripción de la
  tienda no se cancela**: la persona la cancela en la tienda. Ya está avisado
  en el flujo de borrado; con prueba gratis hay que repetirlo en el paywall.

## 4. Proveedor de pagos

### Lo que ya hay

RevenueCat (`react-native-purchases`, `src/lib/revenuecat.ts`) sobre App Store
y Google Play, con webhook a Convex. Contrato estable en
`docs/revenuecat-sandbox.md`: entitlement `pro`, offering `default`, paquetes
`pro_monthly` y `pro_annual`.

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
| Mensual | `pro_monthly` | **US$2.99/mes** | Confirmado (`PRO_MONTHLY_PRICE_USD`) |
| Anual | `pro_annual` | **US$24.99/año** (30 % menos que 12 × 2.99 = 35.88) | Confirmado (`PRO_ANNUAL_PRICE_USD`) |
| Prueba gratis | Oferta introductoria en los dos planes | 7 días, después se cobra el plan elegido | Confirmado (`PRO_TRIAL_DAYS`) |

Los precios en `src/lib/releaseConfig.ts` solo los usa el modo de prueba: en
una compra real el precio y la prueba llegan de la tienda.

Configuración en App Store Connect, Play Console y RevenueCat, paso a paso:
`docs/revenuecat-sandbox.md` → "Configuración". En resumen: `pro_monthly` y
`pro_annual` en el mismo grupo de suscripción (Apple) con prueba gratis de 1
semana como oferta introductoria; en Play, plan base mensual y anual con una
oferta de 7 días gratis para quien nunca tuvo la suscripción; en RevenueCat,
los dos productos en el entitlement `pro` y los paquetes Monthly y Annual en el
offering `default`.

En código:

- **Convex**: el webhook lee `period_type`, `product_id` e
  `is_trial_conversion` (sección 3).
- **App**: `src/lib/revenuecat.ts` → `getPlanOffers` lee los paquetes
  `monthly` y `annual` de `offerings.current`, con precio localizado, días de
  prueba (`introPrice` en 0 en iOS, fase gratis en Android) y % de ahorro;
  `purchasePlan(plan)` compra el elegido.
- **Paywall**: sección 2.

## 6. Funciones exclusivas de Pro

Mecanismo: `convex/premium.ts` → `PREMIUM_FEATURES` +
`PREMIUM_FEATURE_INFO`, y el bloqueo `checkFeature` (actions) o
`premiumGateForUser` (mutations y queries). El comentario de
`PREMIUM_FEATURES` dice cómo agregar una.

**Regla: ninguna función que hoy es gratis pasa a Pro.** Solo entran
funciones nuevas.

Hoy exclusiva:

- **Preparar para mi grupo** (#188, `qa.prepareGroupGuide`).

Propuestas (sin implementar, todas funciones nuevas):

| Propuesta | Por qué Pro | Regla dura |
| --- | --- | --- |
| Estudio guiado de un libro (varios días, con preguntas por capítulo) | Cuesta IA por día y es para quien ya usa Preguntar a diario | #4: cada pregunta anclada al RAG, como la guía de grupo |
| Guía de grupo para una serie de capítulos (célula de varias semanas) | Extiende la exclusiva que ya existe | #4 |
| Exportar la guía de grupo o las notas de sermón en PDF para imprimir | Útil para líderes; sin costo de IA extra | — |
| Historias ilustradas en alta resolución para imprimir | Las historias ya son lo más caro; la versión de pantalla sigue con su límite gratis | — |

Cada una necesita su diseño en Claude Design antes de codearse (regla dura #1).

## Pasos 1 y 2 (en código)

- `convex/premium.ts`: `isPremium(ctx, userId)` (el flag), `PREMIUM_FEATURES`
  y el bloqueo del servidor.
- `quotas.ts` usa el mismo `isPremium` para "Pro no tiene límite".
- La función bloqueada es **Preparar para mi grupo** (`qa.prepareGroupGuide`):
  `checkFeature({ feature: "groupGuide" })` corre antes de tocar la cuota o a
  cualquier proveedor; si es falso devuelve `pro_required` (lo que la app ya
  entiende). Es la que menos cambia a quien no paga: ya era Pro desde #188 y su
  entrada en el lector solo aparece con pagos encendidos.
- Webhook con prueba y conversión, métricas `trial.*`, planes en la app y
  paywall de dos planes (secciones 2, 3 y 5).

Tests: `convex/premium.test.ts`, `convex/entitlements.test.ts` (prueba gratis),
`convex/adminAdapter.test.ts` (métricas), `convex/rag/groupGuide.test.ts`,
`src/lib/revenuecat.test.ts`, `src/lib/freeRelease.test.ts` y
`src/lib/paywallCopy.test.ts`.

## Lo que Luis todavía tiene que hacer

1. **Apple**: acuerdo de apps pagadas, cuenta bancaria y datos fiscales de
   Honduras; inscribirse al Small Business Program; crear `pro_monthly` y
   `pro_annual` en un grupo con prueba gratis de 1 semana.
2. **Google**: perfil de pagos con cuenta bancaria y datos fiscales;
   suscripciones `pro_monthly` y `pro_annual` con oferta de 7 días gratis;
   verificar si Honduras tiene facturación alternativa (no la asumimos).
3. **RevenueCat**: importar los dos productos, adjuntarlos a `pro`, paquetes
   Monthly y Annual en `default`, webhook a Convex.
4. **Claude Design**: el paywall de dos planes (regla dura #1) y el diseño de
   cada función exclusiva nueva que se apruebe de la sección 6.
5. Elegir qué propuestas de la sección 6 entran en v1.
