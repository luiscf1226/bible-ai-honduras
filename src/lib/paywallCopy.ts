import { QUOTA_LIMITS } from "../../convex/quotaLimits";
import type { MonthlyOfferResult, PlanOffersResult, ProPlan, PurchaseResult } from "./revenuecat";

/** Cualquier resultado de oferta: un plan o los dos. */
type OfferStatus = MonthlyOfferResult | PlanOffersResult;

// El número de devocionales sale de la cuota real (el prototipo decía "dos").
export const PAYWALL_FEATURES = [
  { subtitle: "Q&A guiado y pregunta libre, todo el día", title: "Preguntas sin contar" },
  { subtitle: `Sin cortes a media conversación, no ${QUOTA_LIMITS.voices} mensajes al día`, title: "Conversaciones largas con los personajes" },
  { subtitle: `Cada vez que lo necesites, no ${QUOTA_LIMITS.feelings} al día`, title: "Devocionales para lo que estés viviendo" },
  { subtitle: `Todas las que quieras, no ${QUOTA_LIMITS.stories} al día`, title: "Historias ilustradas ilimitadas" },
] as const;

/** Modo de prueba (`EXPO_PUBLIC_PAYMENTS_MODE=test`): la compra es simulada. */
export const PAYWALL_TEST_MODE_NOTICE = "Modo de prueba: no se cobra nada. Pro se activa por 30 días en esta cuenta.";

// Nombre de la suscripción cuando la tienda no manda el suyo.
export const PAYWALL_PRODUCT_NAME = "Bible AI Honduras Pro";

/**
 * Precio, duración y renovación (#144, App Store 3.1.2). El precio llega de la
 * tienda ya localizado (`product.priceString`): acá nunca se escribe un monto.
 */
export function paywallPriceHint(plan: ProPlan = "monthly"): string {
  return plan === "annual" ? "al año · se renueva sola" : "al mes · se renueva sola";
}

export const PAYWALL_PLAN_LABEL: Record<ProPlan, string> = { monthly: "Mensual", annual: "Anual" };

/** Marca del plan anual. El % sale de los precios de la tienda, nunca escrito a mano. */
export function annualBadge(savingsPercent: number | null): string {
  return savingsPercent ? `El que más ahorra · ${savingsPercent} % menos` : "El que más ahorra";
}

/** Línea de la prueba en la tarjeta del plan, solo si la tienda la ofrece a esta cuenta. */
export function trialHint(trialDays: number | null): string | null {
  return trialDays ? `Primeros ${trialDays} días gratis` : null;
}

export function paywallCtaLabel(trialDays: number | null): string {
  return trialDays ? `Probar ${trialDays} días gratis` : "Empezar con Pro";
}

// Dónde se cancela: las dos tiendas piden decirlo junto a una prueba gratis.
const CANCEL_WHERE =
  "Cancelala desde Ajustes › tu nombre › Suscripciones en iPhone, o desde Play Store › Pagos y suscripciones en Android,";

/**
 * Términos de la suscripción (App Store 3.1.2, Google Play): qué se cobra,
 * cuánto, cuándo, que se renueva sola y cómo cancelar. Con prueba gratis dice
 * que el primer cobro llega al terminarla.
 */
export function paywallRenewalTerms(params: {
  priceString: string;
  productName?: string | null;
  plan?: ProPlan;
  trialDays?: number | null;
}): string {
  const name = params.productName?.trim() || PAYWALL_PRODUCT_NAME;
  const annual = params.plan === "annual";
  const kind = annual ? "anual" : "mensual";
  const every = annual ? "cada año" : "cada mes";
  const period = annual ? "el año" : "el mes";
  if (params.trialDays) {
    return (
      `${name}: ${params.trialDays} días gratis y después suscripción ${kind} de ${params.priceString}. ` +
      `El primer cobro se hace a tu cuenta de App Store o Google Play cuando termina la prueba, y después ` +
      `se renueva automáticamente ${every} por el mismo precio. ${CANCEL_WHERE} al menos 24 horas antes ` +
      `de que termine la prueba para que no se cobre, o antes de que termine ${period} para que no se renueve.`
    );
  }
  return (
    `${name}: suscripción ${kind} de ${params.priceString}. Se renueva automáticamente ${every} ` +
    `y se cobra a tu cuenta de App Store o Google Play. ${CANCEL_WHERE} al menos 24 horas ` +
    `antes de que termine ${period} para que no se renueve.`
  );
}

/** Estado de la oferta mientras se carga o si no llegó. `null` = hay precio, no hay aviso. */
export function offerNotice(result: OfferStatus | undefined): string | null {
  if (result === undefined) return "Buscando el precio en la tienda…";
  if (result.ok) return null;
  switch (result.reason) {
    case "not_configured":
      return "Pro todavía no está a la venta. Escribinos y te lo activamos.";
    case "dev_build_required":
      return "La compra se completa en la app instalada desde la tienda. Seguí en la versión gratis por ahora.";
    case "network_error":
      return "No pudimos conectar con la tienda. Revisá tu conexión y probá de nuevo.";
    case "offering_unavailable":
      return "Pro no está disponible en este momento. Probá de nuevo más tarde.";
  }
}

/** La oferta falló de una forma que vale la pena reintentar. */
export function offerRetryable(result: OfferStatus | undefined): boolean {
  return result !== undefined && !result.ok && (result.reason === "network_error" || result.reason === "offering_unavailable");
}

/**
 * Aviso después de tocar comprar o restaurar. Ningún fallo desbloquea Pro: Pro
 * solo llega por `entitlements.mine` (el webhook). Cancelar no es un error.
 */
export function purchaseNotice(result: PurchaseResult, action: "purchase" | "restore"): string | null {
  if (result.ok || result.reason === "user_cancelled") return null;
  switch (result.reason) {
    case "dev_build_required":
      return action === "purchase"
        ? "La compra se completa en la app instalada desde la tienda. Seguí en la versión gratis por ahora."
        : "La restauración se completa en la app instalada desde la tienda. Seguí en la versión gratis por ahora.";
    case "network_error":
      return "No pudimos conectar con la tienda. Revisá tu conexión y probá de nuevo.";
    case "offering_unavailable":
      return "Pro no está disponible en este momento. Probá de nuevo más tarde.";
    case "not_configured":
      return "Pro todavía no está a la venta. Escribinos y te lo activamos.";
    case "purchase_failed":
      return action === "purchase"
        ? "No pudimos completar la compra. Seguí en la versión gratis por ahora."
        : "No encontramos una compra para restaurar con esta cuenta de la tienda.";
  }
}
