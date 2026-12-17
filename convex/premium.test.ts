import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";

import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { PREMIUM_FEATURE_INFO, PREMIUM_FEATURES, isPremium, premiumGate, premiumGateForUser } from "./premium";
import schema from "./schema";

const modules = {
  "./_generated/api.js": () => import("./_generated/api"),
  "./users.ts": () => import("./users"),
  "./entitlements.ts": () => import("./entitlements"),
  "./premium.ts": () => import("./premium"),
};

const DAY_MS = 24 * 60 * 60 * 1000;

function asUser(t: ReturnType<typeof convexTest>, clerkId: string) {
  return t.withIdentity({ subject: clerkId, issuer: "https://example-dev.clerk.accounts.dev" });
}

async function signUp(t: ReturnType<typeof convexTest>, clerkId: string): Promise<Id<"users">> {
  await asUser(t, clerkId).mutation(api.users.upsert, {});
  return t.run(async (ctx) => {
    const users = await ctx.db.query("users").collect();
    return users.find((user) => user.clerkId === clerkId)!._id;
  });
}

async function setEntitlement(
  t: ReturnType<typeof convexTest>,
  userId: Id<"users">,
  row: { isPro: boolean; expiresAt?: number; source?: string },
) {
  await t.run((ctx) =>
    ctx.db.insert("entitlements", {
      userId,
      isPro: row.isPro,
      expiresAt: row.expiresAt,
      source: row.source ?? "revenuecat_webhook",
      updatedAt: Date.now(),
    }),
  );
}

describe("premiumGate", () => {
  it("bloquea con is_premium falso y deja pasar con verdadero", () => {
    expect(premiumGate(false, "groupGuide")).toEqual({ allowed: false, reason: "premium_required", feature: "groupGuide" });
    expect(premiumGate(true, "groupGuide")).toEqual({ allowed: true });
  });

  it("hoy hay una sola función exclusiva, y cada una tiene su descripción", () => {
    expect(PREMIUM_FEATURES).toEqual(["groupGuide"]);
    expect(Object.keys(PREMIUM_FEATURE_INFO).sort()).toEqual([...PREMIUM_FEATURES].sort());
  });

  it("premiumGateForUser bloquea o deja pasar desde una mutation o query", async () => {
    const t = convexTest(schema, modules);
    const free = await signUp(t, "gate_user_gratis");
    const pro = await signUp(t, "gate_user_pro");
    await setEntitlement(t, pro, { isPro: true });
    expect((await t.run((ctx) => premiumGateForUser(ctx, free, "groupGuide"))).allowed).toBe(false);
    expect(await t.run((ctx) => premiumGateForUser(ctx, pro, "groupGuide"))).toEqual({ allowed: true });
  });

  it("una prueba gratis vigente desbloquea las funciones exclusivas", async () => {
    const t = convexTest(schema, modules);
    const userId = await signUp(t, "gate_trial");
    await setEntitlement(t, userId, { isPro: true, expiresAt: Date.now() + 7 * DAY_MS });
    await t.run(async (ctx) => ctx.db.patch((await ctx.db.query("entitlements").first())!._id, { periodType: "TRIAL" }));
    expect((await t.run((ctx) => premiumGateForUser(ctx, userId, "groupGuide"))).allowed).toBe(true);
  });
});

describe("isPremium — reutiliza la fila de entitlements", () => {
  it("sin fila es falso", async () => {
    const t = convexTest(schema, modules);
    const userId = await signUp(t, "premium_sin_fila");
    expect(await t.run((ctx) => isPremium(ctx, userId))).toBe(false);
  });

  it("isPro vigente es verdadero, venga del webhook, de la beta o del modo de prueba", async () => {
    for (const source of ["revenuecat_webhook", "beta_manual", "test_mode"]) {
      const t = convexTest(schema, modules);
      const userId = await signUp(t, `premium_${source}`);
      await setEntitlement(t, userId, { isPro: true, expiresAt: Date.now() + DAY_MS, source });
      expect(await t.run((ctx) => isPremium(ctx, userId))).toBe(true);
    }
  });

  it("isPro falso o vencido es falso", async () => {
    const t = convexTest(schema, modules);
    const off = await signUp(t, "premium_off");
    const expired = await signUp(t, "premium_vencido");
    await setEntitlement(t, off, { isPro: false });
    await setEntitlement(t, expired, { isPro: true, expiresAt: Date.now() - 1 });
    expect(await t.run((ctx) => isPremium(ctx, off))).toBe(false);
    expect(await t.run((ctx) => isPremium(ctx, expired))).toBe(false);
  });

  it("coincide con entitlements.mine, que lee la app", async () => {
    const t = convexTest(schema, modules);
    const userId = await signUp(t, "premium_mine");
    await setEntitlement(t, userId, { isPro: true });
    expect(await asUser(t, "premium_mine").query(api.entitlements.mine, {})).toMatchObject({ isPro: true });
    expect(await t.run((ctx) => isPremium(ctx, userId))).toBe(true);
  });
});

describe("premium.checkFeature — bloqueo del servidor", () => {
  it("cuenta gratis: bloqueada", async () => {
    const t = convexTest(schema, modules);
    await signUp(t, "gate_gratis");
    await expect(
      asUser(t, "gate_gratis").query(internal.premium.checkFeature, { feature: "groupGuide" }),
    ).resolves.toEqual({ allowed: false, reason: "premium_required", feature: "groupGuide" });
  });

  it("cuenta premium: permitida", async () => {
    const t = convexTest(schema, modules);
    const userId = await signUp(t, "gate_pro");
    await setEntitlement(t, userId, { isPro: true });
    await expect(
      asUser(t, "gate_pro").query(internal.premium.checkFeature, { feature: "groupGuide" }),
    ).resolves.toEqual({ allowed: true });
  });

  it("Pro vencido vuelve a quedar bloqueado", async () => {
    const t = convexTest(schema, modules);
    const userId = await signUp(t, "gate_vencido");
    await setEntitlement(t, userId, { isPro: true, expiresAt: Date.now() - 1 });
    expect((await asUser(t, "gate_vencido").query(internal.premium.checkFeature, { feature: "groupGuide" })).allowed).toBe(false);
  });

  it("sin sesión o sin users.upsert: bloqueada", async () => {
    const t = convexTest(schema, modules);
    expect((await t.query(internal.premium.checkFeature, { feature: "groupGuide" })).allowed).toBe(false);
    expect((await asUser(t, "gate_sin_fila").query(internal.premium.checkFeature, { feature: "groupGuide" })).allowed).toBe(false);
  });
});
