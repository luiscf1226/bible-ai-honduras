/**
 * RevenueCat SDK — compra y restore solamente.
 *
 * Nunca leas CustomerInfo / entitlements.active.pro para decidir isPro.
 * La autoridad es Convex `entitlements.mine` (el webhook escribe esa fila).
 *
 * `app_user_id` DEBE ser el Clerk `identity.subject` — el mismo string que
 * se guarda en `users.clerkId`. El webhook busca al usuario por ese id.
 *
 * Contrato de producto (nombres estables):
 *   entitlement `pro` · offering `default` · paquetes Monthly (`pro_monthly`)
 *   y Annual (`pro_annual`), los dos con prueba gratis de 7 días como oferta
 *   introductoria de la tienda (docs/revenuecat-sandbox.md).
 * El precio vive en App Store / Google Play y llega por RevenueCat ya
 * localizado (`product.priceString`, #144). Ni este módulo ni la UI lo escriben.
 *
 * Expo Go y web no completan una compra real. Hace falta un development build.
 */

import { paymentsMode, PRO_ANNUAL_PRICE_USD, PRO_MONTHLY_PRICE_USD, PRO_TRIAL_DAYS } from "./releaseConfig";

export const REVENUECAT_PRODUCT = {
  entitlementId: "pro",
  offeringId: "default",
  productId: "pro_monthly",
  annualProductId: "pro_annual",
} as const;

export type ProPlan = "monthly" | "annual";
export const PRO_PLANS: readonly ProPlan[] = ["monthly", "annual"];

export const REVENUECAT_ENTITLEMENT_ID = REVENUECAT_PRODUCT.entitlementId;
export const REVENUECAT_OFFERING_ID = REVENUECAT_PRODUCT.offeringId;
export const REVENUECAT_TEST_STORE_PRODUCT_ID = REVENUECAT_PRODUCT.productId;

export type PurchaseResult =
  | { ok: true }
  | {
      ok: false;
      reason:
        | "not_configured"
        | "dev_build_required"
        | "user_cancelled"
        | "offering_unavailable"
        | "network_error"
        | "purchase_failed";
    };

/** Lo que el paywall necesita del paquete mensual, sin tipos del SDK. */
export type MonthlyOffer = {
  /** Precio localizado por la tienda, p. ej. "US$4.99" o "L 124.00". */
  priceString: string;
  /** Nombre del producto en la tienda (lo que Apple muestra en la hoja de compra). */
  title: string | null;
};

export type OfferFailureReason = "not_configured" | "dev_build_required" | "offering_unavailable" | "network_error";

export type MonthlyOfferResult = { ok: true; offer: MonthlyOffer } | { ok: false; reason: OfferFailureReason };

/** Un plan del paywall con lo que manda la tienda. */
export type PlanOffer = MonthlyOffer & {
  plan: ProPlan;
  /** Precio numérico en la moneda de la tienda; solo para calcular el ahorro. */
  price: number | null;
  /** Días de prueba gratis si la tienda la ofrece a esta cuenta; si no, null. */
  freeTrialDays: number | null;
};

export type PlanOffers = {
  monthly: PlanOffer | null;
  annual: PlanOffer | null;
  /** Cuánto menos cuesta el anual que 12 meses, en %, con precios de la tienda. */
  annualSavingsPercent: number | null;
};

export type PlanOffersResult = { ok: true; offers: PlanOffers } | { ok: false; reason: OfferFailureReason };

type BillingPeriod = { unit?: string; value?: number } | null;

/** Lo mínimo del paquete de RevenueCat que se lee acá. */
type RevenueCatPackage = {
  product?: {
    priceString?: string;
    title?: string;
    price?: number;
    // iOS (y Android en SDKs que lo completan): oferta introductoria.
    introPrice?: { price?: number; periodUnit?: string; periodNumberOfUnits?: number } | null;
    // Android: fase gratis de la opción por defecto del plan base.
    defaultOption?: { freePhase?: { billingPeriod?: BillingPeriod } | null } | null;
  } | null;
};

export class RevenueCatDevBuildRequiredError extends Error {
  constructor() {
    super(
      "RevenueCat requiere un development build de Expo (no Expo Go). El Test Store no funciona en Expo Go.",
    );
    this.name = "RevenueCatDevBuildRequiredError";
  }
}

export type RevenueCatNative = {
  configure: (config: { apiKey: string; appUserID?: string }) => unknown;
  logIn: (appUserID: string) => Promise<unknown>;
  // Opcional: no todas las versiones del binding lo exponen, y los fakes de
  // los tests que solo prueban compra no tienen por qué implementarlo.
  logOut?: () => Promise<unknown>;
  getOfferings: () => Promise<{
    current?: { monthly?: RevenueCatPackage | null; annual?: RevenueCatPackage | null } | null;
  }>;
  purchasePackage: (pkg: unknown) => Promise<unknown>;
  restorePurchases: () => Promise<unknown>;
  // Atributos del suscriptor en RevenueCat (`referred_by`). Opcional por lo
  // mismo que `logOut`.
  setAttributes?: (attributes: Record<string, string | null>) => Promise<unknown> | unknown;
};

type NativeOverride = RevenueCatNative | null | undefined;

let nativeOverride: NativeOverride;
let configured = false;

export function setRevenueCatNativeForTests(native: NativeOverride): void {
  nativeOverride = native;
  configured = false;
}

export function resetRevenueCatForTests(): void {
  nativeOverride = undefined;
  configured = false;
}

/**
 * Compra real por RevenueCat: solo en modo `revenuecat` y con la key pública.
 * Sin eso la UI *oculta* el CTA, no lo deja romper — Apple rechaza builds que
 * muestran precio sin IAP funcional. `isPro` lo sigue mandando Convex
 * `entitlements.mine`, así que un Pro otorgado a mano funciona igual.
 */
export function purchasesConfigured(): boolean {
  return paymentsMode() === "revenuecat" && Boolean(process.env.EXPO_PUBLIC_REVENUECAT_API_KEY);
}

/** Oferta de la compra simulada (modo `test`): nunca llega a una tienda. */
export const TEST_MODE_OFFER: MonthlyOffer = {
  priceString: `US$${PRO_MONTHLY_PRICE_USD.toFixed(2)}`,
  title: "Bible AI Honduras Pro (prueba)",
};

/** Los dos planes del modo de prueba, con los precios de docs/premium.md. */
export const TEST_MODE_PLAN_OFFERS: PlanOffers = {
  monthly: { ...TEST_MODE_OFFER, plan: "monthly", price: PRO_MONTHLY_PRICE_USD, freeTrialDays: PRO_TRIAL_DAYS },
  annual: {
    priceString: `US$${PRO_ANNUAL_PRICE_USD.toFixed(2)}`,
    title: "Bible AI Honduras Pro anual (prueba)",
    plan: "annual",
    price: PRO_ANNUAL_PRICE_USD,
    freeTrialDays: PRO_TRIAL_DAYS,
  },
  annualSavingsPercent: annualSavingsPercent(PRO_MONTHLY_PRICE_USD, PRO_ANNUAL_PRICE_USD),
};

/** % que se ahorra con el anual contra 12 meses. null si no se puede saber o no ahorra. */
export function annualSavingsPercent(monthly: number | null | undefined, annual: number | null | undefined): number | null {
  if (!monthly || !annual || monthly <= 0 || annual <= 0) return null;
  const percent = Math.round((1 - annual / (monthly * 12)) * 100);
  return percent > 0 ? percent : null;
}

function publicApiKey(): string {
  const key = process.env.EXPO_PUBLIC_REVENUECAT_API_KEY;
  if (!key) {
    throw new Error(
      "Falta EXPO_PUBLIC_REVENUECAT_API_KEY. Copiá .env.example a .env.local.",
    );
  }
  return key;
}

function isStoreClient(executionEnvironment: string | null | undefined): boolean {
  return executionEnvironment === "storeClient";
}

async function loadNative(): Promise<RevenueCatNative | null> {
  if (nativeOverride !== undefined) {
    return nativeOverride;
  }

  try {
    // Evitar import(): Metro evalúa todos los getters del paquete.
    const { Platform } = require("react-native") as typeof import("react-native");
    // En web no hay compra. La excepción es el harness de QA
    // (qa-harness/README.md), que mockea el SDK para fotografiar el paywall.
    if (Platform.OS === "web" && process.env.EXPO_PUBLIC_QA_HARNESS !== "1") {
      return null;
    }
    const Constants = (await import("expo-constants")).default;
    if (isStoreClient(Constants.executionEnvironment)) {
      return null;
    }
    const mod = await import("react-native-purchases");
    return mod.default as unknown as RevenueCatNative;
  } catch {
    return null;
  }
}

async function ensureConfigured(native: RevenueCatNative, clerkUserId?: string): Promise<void> {
  if (configured) {
    return;
  }
  native.configure({
    apiKey: publicApiKey(),
    appUserID: clerkUserId,
  });
  configured = true;
}

function isUserCancelled(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "userCancelled" in error &&
    (error as { userCancelled?: boolean }).userCancelled === true
  );
}

// Códigos de `PURCHASES_ERROR_CODE` del SDK: sin red / sin conexión / la
// tienda tardó demasiado. Se comparan como string para no importar el SDK.
const NETWORK_ERROR_CODES = new Set(["10", "32", "35"]);

function isNetworkError(error: unknown): boolean {
  if (typeof error !== "object" || error === null || !("code" in error)) return false;
  return NETWORK_ERROR_CODES.has(String((error as { code?: unknown }).code));
}

export function configure(): string {
  return publicApiKey();
}

export async function logIn(clerkUserId: string): Promise<PurchaseResult> {
  if (!clerkUserId) {
    throw new Error(
      "logIn requiere clerkUserId = Clerk identity.subject (users.clerkId)",
    );
  }
  if (!purchasesConfigured()) {
    return { ok: false, reason: "not_configured" };
  }
  const native = await loadNative();
  if (!native) {
    return { ok: false, reason: "dev_build_required" };
  }
  await ensureConfigured(native, clerkUserId);
  await native.logIn(clerkUserId);
  return { ok: true };
}

/**
 * Deja en RevenueCat quién invitó a esta persona (PRD §9b), como atributo
 * `referred_by`. Así el dashboard de RevenueCat puede cruzar pagos con
 * invitaciones sin depender de Convex. Nunca lanza: medir no puede romper la
 * compra.
 */
export async function setReferralAttribute(code: string): Promise<void> {
  if (!purchasesConfigured()) return;
  try {
    const native = await loadNative();
    if (!native?.setAttributes) return;
    await ensureConfigured(native);
    await native.setAttributes({ referred_by: code });
  } catch {
    // Sin atributo seguimos teniendo `users.referredBy` en Convex.
  }
}

/**
 * Cierra la sesión de RevenueCat al cerrar sesión en la app (#107). Sin esto,
 * el próximo usuario que entre en el mismo dispositivo hereda el App User ID
 * anterior y sus compras se le atribuyen a la cuenta equivocada.
 *
 * Nunca lanza: cerrar sesión en Clerk no puede quedar bloqueado porque el SDK
 * de compras se queje (por ejemplo, si el usuario actual ya era anónimo).
 */
export async function logOut(): Promise<PurchaseResult> {
  if (!purchasesConfigured()) {
    return { ok: false, reason: "not_configured" };
  }
  const native = await loadNative();
  if (!native?.logOut) {
    return { ok: false, reason: "dev_build_required" };
  }
  try {
    await ensureConfigured(native);
    await native.logOut();
    return { ok: true };
  } catch {
    return { ok: false, reason: "purchase_failed" };
  }
}

async function identify(native: RevenueCatNative, clerkUserId?: string): Promise<void> {
  await ensureConfigured(native, clerkUserId);
  if (clerkUserId) await native.logIn(clerkUserId);
}

function offerFrom(monthly: RevenueCatPackage | null | undefined): MonthlyOffer | null {
  const priceString = monthly?.product?.priceString?.trim();
  if (!priceString) return null;
  const title = monthly?.product?.title?.trim();
  return { priceString, title: title ? title : null };
}

const PERIOD_DAYS: Record<string, number> = { DAY: 1, WEEK: 7, MONTH: 30, YEAR: 365 };

function periodDays(unit: string | undefined, value: number | undefined): number | null {
  const days = unit ? PERIOD_DAYS[unit.toUpperCase()] : undefined;
  return days && value && value > 0 ? days * value : null;
}

/** Días de prueba gratis que la tienda ofrece a esta cuenta (si ya la usó, no viene). */
export function freeTrialDaysOf(pkg: RevenueCatPackage | null | undefined): number | null {
  const intro = pkg?.product?.introPrice;
  if (intro && intro.price === 0) {
    const days = periodDays(intro.periodUnit, intro.periodNumberOfUnits);
    if (days) return days;
  }
  const free = pkg?.product?.defaultOption?.freePhase?.billingPeriod;
  return periodDays(free?.unit, free?.value);
}

function planOfferFrom(plan: ProPlan, pkg: RevenueCatPackage | null | undefined): PlanOffer | null {
  const offer = offerFrom(pkg);
  if (!offer) return null;
  const price = typeof pkg?.product?.price === "number" ? pkg.product.price : null;
  return { ...offer, plan, price, freeTrialDays: freeTrialDaysOf(pkg) };
}

/** Planes mensual y anual del offering current. Basta con uno para vender. */
export function planOffersFrom(current: { monthly?: RevenueCatPackage | null; annual?: RevenueCatPackage | null } | null | undefined): PlanOffers | null {
  const monthly = planOfferFrom("monthly", current?.monthly);
  const annual = planOfferFrom("annual", current?.annual);
  if (!monthly && !annual) return null;
  return { monthly, annual, annualSavingsPercent: annualSavingsPercent(monthly?.price, annual?.price) };
}

/**
 * Precio real de los paquetes mensual y anual del offering `default`. Igual
 * que el mensual (#144): sin precio de la tienda, ese plan no se muestra.
 */
export async function getPlanOffers(clerkUserId?: string): Promise<PlanOffersResult> {
  if (paymentsMode() === "test") {
    return { ok: true, offers: TEST_MODE_PLAN_OFFERS };
  }
  if (!purchasesConfigured()) {
    return { ok: false, reason: "not_configured" };
  }
  const native = await loadNative();
  if (!native) {
    return { ok: false, reason: "dev_build_required" };
  }
  try {
    await ensureConfigured(native, clerkUserId);
    const offerings = await native.getOfferings();
    const offers = planOffersFrom(offerings.current);
    return offers ? { ok: true, offers } : { ok: false, reason: "offering_unavailable" };
  } catch (error) {
    return { ok: false, reason: isNetworkError(error) ? "network_error" : "offering_unavailable" };
  }
}

/**
 * Precio real del paquete mensual del offering `default` (#144). El paywall
 * no muestra precio ni deja comprar hasta tener esto: Apple rechaza un precio
 * escrito a mano que no coincide con el de la tienda.
 */
export async function getMonthlyOffer(clerkUserId?: string): Promise<MonthlyOfferResult> {
  if (paymentsMode() === "test") {
    return { ok: true, offer: TEST_MODE_OFFER };
  }
  if (!purchasesConfigured()) {
    return { ok: false, reason: "not_configured" };
  }
  const native = await loadNative();
  if (!native) {
    return { ok: false, reason: "dev_build_required" };
  }
  try {
    await ensureConfigured(native, clerkUserId);
    const offerings = await native.getOfferings();
    const offer = offerFrom(offerings.current?.monthly);
    return offer ? { ok: true, offer } : { ok: false, reason: "offering_unavailable" };
  } catch (error) {
    return { ok: false, reason: isNetworkError(error) ? "network_error" : "offering_unavailable" };
  }
}

export async function purchaseMonthly(clerkUserId?: string): Promise<PurchaseResult> {
  return purchasePlan("monthly", clerkUserId);
}

/** Compra el paquete del plan elegido (`monthly` o `annual`) del offering current. */
export async function purchasePlan(plan: ProPlan, clerkUserId?: string): Promise<PurchaseResult> {
  if (!purchasesConfigured()) {
    return { ok: false, reason: "not_configured" };
  }
  const native = await loadNative();
  if (!native) {
    return { ok: false, reason: "dev_build_required" };
  }
  try {
    // `app_user_id` = Clerk userId antes de comprar. Dentro del try: sin red,
    // `logIn` también falla y no puede escaparse como excepción.
    await identify(native, clerkUserId);
    const offerings = await native.getOfferings();
    const pkg = offerings.current?.[plan];
    if (!pkg) {
      return { ok: false, reason: "offering_unavailable" };
    }
    await native.purchasePackage(pkg);
    return { ok: true };
  } catch (error) {
    if (isUserCancelled(error)) {
      return { ok: false, reason: "user_cancelled" };
    }
    if (isNetworkError(error)) {
      return { ok: false, reason: "network_error" };
    }
    return { ok: false, reason: "purchase_failed" };
  }
}

export async function restorePurchases(clerkUserId?: string): Promise<PurchaseResult> {
  if (!purchasesConfigured()) {
    return { ok: false, reason: "not_configured" };
  }
  const native = await loadNative();
  if (!native) {
    return { ok: false, reason: "dev_build_required" };
  }
  try {
    await identify(native, clerkUserId);
    await native.restorePurchases();
    return { ok: true };
  } catch (error) {
    return { ok: false, reason: isNetworkError(error) ? "network_error" : "purchase_failed" };
  }
}
