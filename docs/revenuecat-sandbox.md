# RevenueCat sandbox — Pro mensual y anual con prueba de 7 días

La app Expo ya existe. El contrato de producto se puede crear ahora en el
**Test Store** de RevenueCat. Una compra real en Test Store **no corre en CI**:
hace falta un humano en el dashboard y un **Expo development build**. Expo Go
solo mockea las APIs y no puede completar una compra.

Convex es la fuente de verdad de Pro (`entitlements`). El SDK de la app
(`src/lib/revenuecat.ts`) solo compra y restaura; **nunca** lee `CustomerInfo`
para decidir `isPro`. La UI lee `entitlements.mine`. Plan completo y por qué:
`docs/premium.md`.

## Product contract (nombres estables)

| Objeto RevenueCat | Valor |
| --- | --- |
| Entitlement ID | `pro` (los dos productos dan el mismo) |
| Offering ID | `default` (marcar Current) |
| Paquete mensual | Monthly (`$rc_monthly`) → producto `pro_monthly` |
| Paquete anual | Annual (`$rc_annual`) → producto `pro_annual` |
| Precio mensual | US$2.99 / 1 mes, auto-renovable (confirmado por Luis) |
| Precio anual | US$24.99 / 1 año, auto-renovable (confirmado por Luis) |
| Prueba gratis | 7 días en los **dos** planes, como oferta introductoria de cada tienda |

No hardcodear precios como precio de checkout en UI (#30). El paywall muestra
el string localizado que entrega la store, y la prueba solo si la tienda la
ofrece a esa cuenta (`introPrice` en 0 en iOS, fase gratis en Android).
`PRO_MONTHLY_PRICE_USD` / `PRO_ANNUAL_PRICE_USD` (`src/lib/releaseConfig.ts`)
solo los usa el modo de prueba.

`app_user_id` de RevenueCat **debe** ser el Clerk `identity.subject` (el mismo
string que `users.clerkId`). `src/lib/revenuecat.ts` → `logIn(clerkUserId)`.

## Lo que el webhook guarda de la prueba

`POST /revenuecat` lee `type`, `entitlement_ids`, `expiration_at_ms`,
`period_type`, `product_id` e `is_trial_conversion`
(`convex/entitlements.ts`).

| Evento | Pro | Conversión (`firstProAt`) | Prueba |
| --- | --- | --- | --- |
| `INITIAL_PURCHASE` con `period_type: TRIAL` | Sí, hasta `expiration_at_ms` | No | `trialStartedAt` |
| `CANCELLATION` / `UNCANCELLATION` en la prueba | Sigue hasta vencer | No | — |
| `RENEWAL` (con `is_trial_conversion`) al terminar la prueba | Sí | **Sí, primer cobro** | `trialConvertedAt` |
| `INITIAL_PURCHASE` con `period_type: NORMAL` (sin prueba) | Sí | **Sí** | — |
| `EXPIRATION` | No | No cambia | — |

Métricas (`npx convex run monetization:report`): `trial.start`,
`trial.converted`; `pro.active`, `pro.new` y `pro.conversion` ya no cuentan
a quien está en la prueba.

## Configuración (humano — este PR no toca ninguna tienda)

### App Store Connect

1. Acuerdo de apps pagadas aceptado, con cuenta bancaria y datos fiscales.
2. Inscribirse al App Store Small Business Program (15 % en vez de 30 %).
3. Un **grupo de suscripción** (p. ej. "Bible AI Honduras Pro") con dos
   suscripciones auto-renovables: `pro_monthly` (1 mes, US$2.99) y
   `pro_annual` (1 año, US$24.99). Nombre y descripción en español. Mismo
   grupo para que cambiar de plan no cobre dos veces.
4. En cada una: **Oferta introductoria → Prueba gratis → 1 semana**,
   disponible en todos los países donde se venda. Apple da una sola prueba
   por grupo y Apple ID.
5. Captura de pantalla de revisión del paywall y notas de revisión que
   expliquen la prueba.

### Google Play Console

1. Perfil de pagos con cuenta bancaria y datos fiscales; cuentas de prueba de
   licencia.
2. Suscripción `pro_monthly` con plan base mensual auto-renovable (US$2.99) y
   suscripción `pro_annual` con plan base anual auto-renovable (US$24.99).
3. En cada plan base, una **oferta** de prueba gratis: fase gratis de 7 días,
   elegibilidad "Adquisición de nuevos clientes → nunca tuvo esta
   suscripción". Activarla.

### RevenueCat

1. Proyecto con las apps de iOS y Android (y el Test Store para probar).
2. **Product catalog**: importar `pro_monthly` y `pro_annual` de cada tienda
   (en Test Store, crearlos con el precio y 7 días de prueba).
3. Entitlement `pro`: adjuntar **los dos** productos de cada tienda.
4. Offering `default` (Current): paquete Monthly con `pro_monthly` y paquete
   Annual con `pro_annual`.
5. Webhook:
   - URL: `https://<deployment>.convex.site/revenuecat`
   - Authorization header en el dashboard: `Bearer <mismo valor que REVENUECAT_WEBHOOK_SECRET>`
   - En Convex: `npx convex env set REVENUECAT_WEBHOOK_SECRET`
   - Enviar eventos sandbox (y más adelante production).
6. Keys públicas por plataforma en EAS (`EXPO_PUBLIC_REVENUECAT_API_KEY`), solo
   en el perfil del build que va a revisión (`docs/monetizacion.md`). Nunca la
   secret API key en la app, nunca en el repo.

### Probar en sandbox

1. Development build (`npx expo run:ios` / `run:android` o EAS) con la key del
   Test Store en `.env.local`.
2. Tras el login de Clerk, abrir el paywall: deben verse los dos planes, el
   anual marcado como "El que más ahorra" y "Probar 7 días gratis".
3. Comprar el anual: el webhook deja `isPro = true`, `periodType = TRIAL`,
   `trialStartedAt` y **sin** `firstProAt`; `quotas.checkAndConsume` deja de
   limitar.
4. Esperar la conversión (en sandbox de Apple una semana dura minutos):
   `RENEWAL` deja `firstProAt` y `trialConvertedAt`.
5. Cancelar durante la prueba y dejar vencer: `EXPIRATION` deja `isPro: false`
   y las cuotas free vuelven.
6. Restore con `restorePurchases`.

Test Store renueva un sub de 1 mes cada 5 minutos y expira después de cinco
renovaciones.

iOS bundle ID y Android application ID finales se confirman antes de productos
reales de App Store / Play. Hoy `app.json` tiene `android.package`
`com.bibleaihonduras.app`; iOS todavía no declara `bundleIdentifier`.

## Lo que el repo todavía NO hace

- No se creó el proyecto en el dashboard ni los productos de Apple/Google (humano).
- El diseño del paywall de dos planes no salió de Claude Design (regla dura #1):
  está detrás de `EXPO_PUBLIC_PAYMENTS_MODE` `test`/`revenuecat`, pendiente de diseño.

## Antes de release (no de este PR)

- Cambiar la Test Store key por las keys de plataforma en builds de store.
- Restore visible + Terms/Privacy en el paywall (#30/#33).
- Compra sandbox real de Apple y de Google license-tester.
- Verificar que EXPIRATION deja `isPro: false` y las cuotas free vuelven.

## Coste (orden de magnitud)

Plan público de RevenueCat: gratis hasta ~$2,500 MTR, después 1% del tracked
revenue. Test Store no genera venta. A $2.99/mes, ~836 suscriptores activos
antes del umbral. Re-chequear al crear la cuenta, y cómo cuenta un cobro
anual en el MTR.

## Fuentes (19–24 agosto 2026)

- [Productos, entitlements, offerings](https://www.revenuecat.com/docs/projects/configuring-products)
- [Test Store](https://www.revenuecat.com/docs/test-and-launch/sandbox/test-store)
- [Expo](https://www.revenuecat.com/docs/getting-started/installation/expo)
- [Identidad / App User ID](https://www.revenuecat.com/docs/customers/identifying-customers)
- [Webhooks](https://www.revenuecat.com/docs/integrations/webhooks)
