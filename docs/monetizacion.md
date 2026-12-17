# Monetización: freemium, Pro a US$2.99, donaciones y métricas

## Límite diario gratis

Los números viven en `convex/quotaLimits.ts` (`QUOTA_LIMITS`). Cambiar uno ahí
cambia el servidor, los textos del límite, el paywall y Ajustes.

| Función | Gratis por día | Costo medido por uso (oct–nov 2026) |
| --- | --- | --- |
| Preguntar | 5 preguntas | ~US$0.006 |
| Personajes (Voces) | 10 mensajes | ~US$0.003 |
| Historias ilustradas | 1 historia | ~US$0.21 (4 imágenes) |
| Sentir | 3 devocionales | ~US$0.007 |
| Fondos con IA | 3 | 1 imagen |

- Se aplica en Convex (`quotas.charge`), nunca solo en la app.
- El día es el de Honduras (UTC-6, sin horario de verano): el contador vuelve
  a las 00:00 de Tegucigalpa (06:00 UTC).
- Pro no tiene límite. Su uso se cuenta igual, para las métricas.
- Volver a abrir una historia ya hecha no gasta.

## Pagos: tres modos

`EXPO_PUBLIC_PAYMENTS_MODE` decide cada binario:

| Modo | Qué pasa | Qué necesita |
| --- | --- | --- |
| `off` (sin valor) | Edición gratuita: límite sin paywall | Nada |
| `test` | Paywall a US$2.99 con compra simulada | `npx convex env set PAYMENTS_TEST_USERS <clerk ids>` |
| `revenuecat` | Compra real por App Store / Google Play | Todo lo de abajo |

El modo de prueba nunca toca una tienda. `entitlements.grantTestPro` solo
funciona para los Clerk ids de `PAYMENTS_TEST_USERS`: como hay un solo Convex
para las tiendas, nadie fuera de la lista se regala Pro. Para repetir el
flujo: `entitlements.cancelTestPro`.

**El modo es del binario, no de una OTA.** `ota.yml` publica con las
variables del environment `production` de EAS al canal `production`, que
usan App Store, Play y el APK. Si `EXPO_PUBLIC_PAYMENTS_MODE` (o las variables
de donación) se ponen en ese environment, la próxima OTA las lleva a todos los
binarios con la misma huella (`runtimeVersion` usa la política fingerprint, y
`react-native-purchases` ya está en master, así que encender pagos no cambia
la huella). Un paywall de prueba en la tienda rompe la guía 3.1.1, y encender
cobros en un binario revisado como gratis rompe la 2.5.2.

Por eso: ponerlas solo en el `env` del perfil de EAS del build que va a
revisión. Pasarlas al environment `production` recién cuando ningún binario
revisado como gratis siga en uso con esa huella (por ejemplo, después de
subir la versión mínima en `appVersion`).

### Probar el límite y el paywall sin backend

```bash
QA_HARNESS=1 EXPO_PUBLIC_PAYMENTS_MODE=test npx expo start --web
# /preguntar?qa=limit → "Seguir sin límite con Pro" → paywall mensual US$2.99 y anual US$24.99 → "Probar 7 días gratis"
```

### Lo que Luis configura para cobrar de verdad

Planes, prueba y pasos completos: `docs/premium.md` y
`docs/revenuecat-sandbox.md` → "Configuración".

1. **App Store Connect**: suscripciones auto-renovables `pro_monthly`
   (US$2.99/mes) y `pro_annual` (US$24.99/año) en un mismo grupo, con prueba
   gratis de 1 semana. Aceptar el acuerdo de apps pagadas, cargar datos
   bancarios y fiscales e inscribirse al Small Business Program.
2. **Google Play Console**: suscripciones `pro_monthly` y `pro_annual` con
   oferta de 7 días gratis. Perfil de pagos y cuentas de prueba de licencia.
3. **RevenueCat**: proyecto con las apps de iOS y Android, entitlement `pro`
   con los dos productos, offering `default` con los paquetes Monthly y
   Annual.
4. **Webhook**: URL `https://<deployment>.convex.site/revenuecat` con el mismo
   secreto que `npx convex env set REVENUECAT_WEBHOOK_SECRET`.
5. **EAS**: `EXPO_PUBLIC_PAYMENTS_MODE=revenuecat` y
   `EXPO_PUBLIC_REVENUECAT_API_KEY` (key pública por plataforma) como
   variables de EAS del perfil que se publica. Nunca en el repo.

El precio que ve la persona en una compra real sale de la tienda ya
localizado; la app no lo escribe (App Store 3.1.2).

## Donaciones

Pantalla `/donar`: explica para qué es y abre el link en el navegador. La app
no procesa pagos.

| Variable | Ejemplo |
| --- | --- |
| `EXPO_PUBLIC_DONATION_URL` | `https://…` (solo https) |
| `EXPO_PUBLIC_DONATION_PLATFORMS` | `android` · `android,ios,web` |

Sin las dos, la entrada de Ajustes no aparece. Cada plataforma se enciende a
mano por las reglas de las tiendas:

- **App Store**: pedir donaciones con un link afuera solo se acepta para una
  organización sin fines de lucro aprobada (guías 3.1.1, 3.2.1(vi) y
  3.2.2(iv)). Una "propina" al desarrollador tiene que ser compra dentro de la
  app. Dejar `ios` fuera hasta tener una ONG aprobada por Apple.
- **Google Play**: una donación sin Google Play Billing solo se acepta para una
  organización exenta de impuestos. Si la cuenta que recibe no lo es, dejar
  `android` fuera del build de Play.
- **APK del sitio**: no pasa por ninguna tienda, pero comparte el canal de OTA
  con Play. Hoy no se puede encender solo para el APK: la primera OTA lo
  apaga o lo prende en los dos.

## Métricas

Todo se calcula en Convex, solo agregados:

```bash
npx convex run monetization:report '{"days": 7}'
```

| Clave | Qué es |
| --- | --- |
| `users.active_1d` / `_7d` / `_30d` | Cuentas que abrieron la app o usaron la IA |
| `quota.usage` (por módulo) | Usos de IA del día, Pro incluido |
| `quota.limit_hit` (por módulo) | Cuentas gratis que gastaron su último uso del día o intentaron pasarse. Con 1 historia al día, hacer una ya cuenta |
| `pro.active` / `pro.new` | Pro pagados vigentes y conversiones nuevas del día (primer cobro real; una prueba gratis no cuenta) |
| `trial.start` / `trial.converted` | Pruebas gratis de 7 días iniciadas y convertidas a pago en el día |
| `pro.conversion` | Pro pagados sobre el total de cuentas |
| `pro.conversion_after_limit` | De quienes llegaron al límite en 30 días, cuántos son Pro. Al recalcular días pasados incluye a quien llegó después |

La foto la arma `adminAdapter.rollupDay` cada hora y también se ve en el
dashboard de admin (sección Pro). Para llenar días pasados:
`npx convex run adminAdapter:backfill '{"days":30}'`.

Privacidad: la cuenta guarda solo los días (YYYY-MM-DD) en que estuvo activa,
los últimos 31 (`users.activeDays`), y el último día en que llegó al límite
(`users.lastLimitHitDay`), en su propia fila. Nunca qué hizo. Se borra con la
cuenta. Por eso un `backfill` de más de 31 días atrás da activos en cero.
