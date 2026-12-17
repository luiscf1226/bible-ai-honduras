import { v } from "convex/values";

import type { Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { internalQuery } from "./_generated/server";
import { entitlementIsActive } from "./entitlements";

/**
 * `is_premium` por usuario (docs/premium.md). No es una columna nueva: es la
 * fila de `entitlements` que ya escriben el webhook de RevenueCat, la beta
 * manual y el modo de prueba, con `isPro` y sin vencer. Una sola definición
 * para las cuotas (`quotas.ts`) y para las funciones premium de abajo, así un
 * Pro comprado, de cortesía o de prueba desbloquea lo mismo (regla dura #3).
 */
export async function isPremium(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">,
  now = Date.now(),
): Promise<boolean> {
  const row = await ctx.db
    .query("entitlements")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .unique();
  return entitlementIsActive(row, now);
}

/**
 * Funciones que solo existen con Pro (no las que Pro deja usar sin límite: eso
 * lo decide `quotas.ts`). Para agregar una:
 *
 * 1. Sumala acá y en `PREMIUM_FEATURE_INFO` (el test exige las dos).
 * 2. En el servidor, antes de tocar cuota o proveedor: desde una action,
 *    `ctx.runQuery(internal.premium.checkFeature, { feature })`; desde una
 *    mutation o query, `premiumGateForUser(ctx, userId, feature)`.
 * 3. Si no pasa, devolvé `pro_required` y que la app muestre "Ver Pro".
 *
 * Nunca se suma algo que hoy es gratis (docs/premium.md): solo funciones nuevas.
 */
export const PREMIUM_FEATURES = ["groupGuide"] as const;
export type PremiumFeature = (typeof PREMIUM_FEATURES)[number];

/** De dónde sale cada función exclusiva, para el doc y para el paywall. */
export const PREMIUM_FEATURE_INFO: Record<PremiumFeature, { title: string; issue: string }> = {
  groupGuide: { title: "Preparar para mi grupo", issue: "#188" },
};

const featureValidator = v.union(...PREMIUM_FEATURES.map((feature) => v.literal(feature)));

export type PremiumGate =
  | { allowed: true }
  | { allowed: false; reason: "premium_required"; feature: PremiumFeature };

export function premiumGate(premium: boolean, feature: PremiumFeature): PremiumGate {
  return premium ? { allowed: true } : { allowed: false, reason: "premium_required", feature };
}

/** El bloqueo desde una mutation o query que ya tiene al usuario. */
export async function premiumGateForUser(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">,
  feature: PremiumFeature,
): Promise<PremiumGate> {
  return premiumGate(await isPremium(ctx, userId), feature);
}

/**
 * El bloqueo del servidor. Sin sesión o sin fila de users cuenta como gratis:
 * quien llama decide si antes exige sesión. `internalQuery`: la app no lo
 * llama, lo llaman las actions de cada función premium.
 */
export const checkFeature = internalQuery({
  args: { feature: featureValidator },
  handler: async (ctx, args): Promise<PremiumGate> => {
    const identity = await ctx.auth.getUserIdentity();
    const user = identity
      ? await ctx.db
          .query("users")
          .withIndex("by_clerk_id", (q) => q.eq("clerkId", identity.subject))
          .unique()
      : null;
    return premiumGate(user ? await isPremium(ctx, user._id) : false, args.feature);
  },
});
