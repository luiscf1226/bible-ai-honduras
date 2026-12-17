import { Redirect } from "expo-router";
import { PAYMENTS_ENABLED, paymentsMode } from "../src/lib/releaseConfig";
import { useAuth } from "@clerk/expo";
import { useMutation, useQuery } from "convex/react";
import { LinearGradient } from "expo-linear-gradient";
import { useCallback, useEffect, useState } from "react";
import { Linking, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { api } from "../convex/_generated/api";
import { Brand } from "../src/components/Brand";
import { goBackOrHome } from "../src/components/ScreenHeader";
import { PRIVACY_POLICY_URL, TERMS_OF_USE_URL } from "../src/lib/legalLinks";
import {
  annualBadge,
  offerNotice,
  offerRetryable,
  PAYWALL_FEATURES,
  PAYWALL_PLAN_LABEL,
  PAYWALL_TEST_MODE_NOTICE,
  paywallCtaLabel,
  paywallPriceHint,
  paywallRenewalTerms,
  purchaseNotice,
  trialHint,
} from "../src/lib/paywallCopy";
import {
  getPlanOffers,
  PRO_PLANS,
  purchasesConfigured,
  purchasePlan,
  restorePurchases,
  type PlanOffersResult,
  type ProPlan,
  type PurchaseResult,
} from "../src/lib/revenuecat";
import { track } from "../src/lib/telemetry";
import { tokens } from "../src/theme/tokens";

export default function PaywallScreen() {
  return PAYMENTS_ENABLED ? <PaidPaywallScreen /> : <Redirect href="/ajustes" />;
}

function PaidPaywallScreen() {
  const { userId } = useAuth();
  const entitlement = useQuery(api.entitlements.mine);
  const grantTestPro = useMutation(api.entitlements.grantTestPro);
  const testMode = paymentsMode() === "test";
  const isPro = entitlement?.isPro === true;
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [awaitingUnlock, setAwaitingUnlock] = useState(false);
  // Precio real de la tienda (#144) para mensual y anual. Sin oferta no hay
  // precio ni compra: Apple rechaza un precio escrito a mano o un CTA que no compra.
  const [offer, setOffer] = useState<PlanOffersResult | undefined>(undefined);
  // El anual va marcado como el que más ahorra y arranca elegido si existe.
  const [plan, setPlan] = useState<ProPlan>("annual");
  const canRestore = purchasesConfigured();
  const offers = offer?.ok ? offer.offers : null;
  const available = PRO_PLANS.filter((candidate) => offers?.[candidate]);
  const selectedPlan = offers?.[plan] ? plan : available[0];
  const selected = selectedPlan && offers ? offers[selectedPlan] : null;
  const priceString = selected?.priceString ?? null;
  const trialDays = selected?.freeTrialDays ?? null;
  const canPurchase = priceString !== null;

  const loadOffer = useCallback(() => {
    setOffer(undefined);
    let alive = true;
    void getPlanOffers(userId ?? undefined)
      .catch((): PlanOffersResult => ({ ok: false, reason: "offering_unavailable" }))
      .then((result) => alive && setOffer(result));
    return () => {
      alive = false;
    };
  }, [userId]);

  useEffect(() => {
    track("paywall_viewed");
  }, []);

  useEffect(() => (isPro ? undefined : loadOffer()), [isPro, loadOffer]);

  useEffect(() => {
    if (!awaitingUnlock || !isPro) {
      return;
    }
    setAwaitingUnlock(false);
    goBackOrHome();
  }, [awaitingUnlock, isPro]);

  const simulatePurchase = async (): Promise<PurchaseResult> => {
    try {
      await grantTestPro({});
      return { ok: true };
    } catch {
      return { ok: false, reason: "purchase_failed" };
    }
  };

  const onSubscribe = async () => {
    if (isPro) {
      goBackOrHome();
      return;
    }
    if (!canPurchase || !selectedPlan) return;
    setBusy(true);
    setNotice(null);
    try {
      const result = testMode ? await simulatePurchase() : await purchasePlan(selectedPlan, userId ?? undefined);
      if (result.ok) {
        track("purchase_completed");
        // Pro llega cuando el webhook escribe `entitlements.mine`; mientras, se espera.
        setAwaitingUnlock(true);
        return;
      }
      setNotice(purchaseNotice(result, "purchase"));
    } catch {
      setNotice("No pudimos abrir la compra. Seguí en la versión gratis por ahora.");
    } finally {
      setBusy(false);
    }
  };

  const onRestore = async () => {
    setBusy(true);
    setNotice(null);
    try {
      const result = await restorePurchases(userId ?? undefined);
      if (result.ok) {
        setAwaitingUnlock(true);
        return;
      }
      setNotice(purchaseNotice(result, "restore"));
    } catch {
      setNotice("No pudimos restaurar la compra. Seguí en la versión gratis por ahora.");
    } finally {
      setBusy(false);
    }
  };

  const offerStatus = isPro ? null : offerNotice(offer);

  return (
    <LinearGradient
      colors={[tokens.paywall.color.bgStart, tokens.paywall.color.bgMid, tokens.paywall.color.bgEnd]}
      locations={[0, 0.6, 1]}
      style={styles.gradient}
    >
      <SafeAreaView style={styles.safe}>
        <ScrollView contentContainerStyle={styles.content}>
          <Pressable
            accessibilityLabel="Cerrar"
            accessibilityRole="button"
            onPress={goBackOrHome}
            style={styles.close}
            testID="paywall-close"
          >
            <Text style={styles.closeIcon}>×</Text>
          </Pressable>

          <View style={styles.logo}>
            <Brand size="medium" />
          </View>

          <Text style={styles.title}>Todo el tiempo que necesites</Text>
          <Text style={styles.subtitle}>Sin contar preguntas, sin esperar a mañana.</Text>

          <View style={styles.features}>
            {PAYWALL_FEATURES.map((feature) => (
              <View key={feature.title} style={styles.featureRow}>
                <Text style={styles.check}>✓</Text>
                <View style={styles.featureText}>
                  <Text style={styles.featureTitle}>{feature.title}</Text>
                  <Text style={styles.featureSubtitle}>{feature.subtitle}</Text>
                </View>
              </View>
            ))}
          </View>

          {offers && !isPro ? (
            <View accessibilityRole="radiogroup" style={styles.plans} testID="paywall-price">
              {available.map((candidate) => {
                const planOffer = offers[candidate]!;
                const isSelected = candidate === selectedPlan;
                const trial = trialHint(planOffer.freeTrialDays);
                return (
                  <Pressable
                    accessibilityRole="radio"
                    accessibilityState={{ checked: isSelected, disabled: busy }}
                    disabled={busy}
                    key={candidate}
                    onPress={() => setPlan(candidate)}
                    style={[styles.planCard, isSelected ? styles.planCardSelected : null]}
                    testID={`paywall-plan-${candidate}`}
                  >
                    <View style={styles.planHeader}>
                      <Text style={styles.planLabel}>{PAYWALL_PLAN_LABEL[candidate]}</Text>
                      {candidate === "annual" ? (
                        <Text style={styles.planBadge} testID="paywall-plan-annual-badge">
                          {annualBadge(offers.annualSavingsPercent)}
                        </Text>
                      ) : null}
                    </View>
                    <View style={styles.planPriceRow}>
                      <Text style={styles.price}>{planOffer.priceString}</Text>
                      <Text style={styles.priceHint}>{paywallPriceHint(candidate)}</Text>
                    </View>
                    {trial ? <Text style={styles.planTrial}>{trial}</Text> : null}
                  </Pressable>
                );
              })}
            </View>
          ) : null}

          {testMode && !isPro ? (
            <Text style={styles.notice} testID="paywall-test-mode">
              {PAYWALL_TEST_MODE_NOTICE}
            </Text>
          ) : null}

          {canPurchase || isPro ? (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ busy, disabled: busy }}
              disabled={busy}
              onPress={() => void onSubscribe()}
              style={({ pressed }) => [styles.cta, pressed && styles.pressed, busy && styles.busy]}
              testID="paywall-subscribe"
            >
              <Text style={styles.ctaLabel}>
                {isPro ? "Ya eres Pro" : busy ? "Abriendo la tienda…" : paywallCtaLabel(trialDays)}
              </Text>
            </Pressable>
          ) : offerStatus ? (
            <View style={styles.offerStatus}>
              <Text style={styles.notice} testID={offer === undefined ? "paywall-offer-loading" : "paywall-pro-notice"}>
                {offerStatus}
              </Text>
              {offerRetryable(offer) ? (
                <Pressable accessibilityRole="button" onPress={loadOffer} style={styles.skip} testID="paywall-offer-retry">
                  <Text style={[styles.skipLabel, styles.legalLink]}>Intentar de nuevo</Text>
                </Pressable>
              ) : null}
            </View>
          ) : null}

          <Pressable accessibilityRole="button" onPress={goBackOrHome} style={styles.skip}>
            <Text style={styles.skipLabel}>Seguir en la versión gratis</Text>
          </Pressable>

          {canRestore && !isPro ? (
            <Pressable
              accessibilityRole="button"
              disabled={busy}
              onPress={() => void onRestore()}
              style={styles.skip}
              testID="paywall-restore"
            >
              <Text style={styles.skipLabel}>Restaurar compras</Text>
            </Pressable>
          ) : null}

          {notice ? (
            <Text accessibilityLiveRegion="polite" style={styles.notice} testID="paywall-notice">
              {notice}
            </Text>
          ) : null}

          {priceString && selectedPlan && !isPro ? (
            <Text style={styles.legal} testID="paywall-renewal-terms">
              {paywallRenewalTerms({ priceString, productName: selected?.title, plan: selectedPlan, trialDays })}
            </Text>
          ) : null}

          {/* App Store 3.1.2: términos y privacidad enlazados desde el paywall. */}
          <View style={styles.legalLinks}>
            <Pressable accessibilityRole="link" onPress={() => void Linking.openURL(TERMS_OF_USE_URL)} testID="paywall-terminos">
              <Text style={[styles.legal, styles.legalLink]}>Términos de uso</Text>
            </Pressable>
            <Text style={styles.legal}>·</Text>
            <Pressable accessibilityRole="link" onPress={() => void Linking.openURL(PRIVACY_POLICY_URL)} testID="paywall-privacidad">
              <Text style={[styles.legal, styles.legalLink]}>Privacidad</Text>
            </Pressable>
          </View>
        </ScrollView>
      </SafeAreaView>
    </LinearGradient>
  );
}

const styles = StyleSheet.create({
  gradient: { flex: 1 },
  safe: { flex: 1 },
  content: { paddingHorizontal: tokens.space.xl, paddingBottom: tokens.space.xl },
  close: {
    alignItems: "center",
    borderColor: tokens.paywall.color.closeBorder,
    borderRadius: tokens.radius.pill,
    borderWidth: 1,
    height: tokens.size.dotActive + tokens.space.md,
    justifyContent: "center",
    width: tokens.size.dotActive + tokens.space.md,
  },
  closeIcon: {
    color: tokens.color.border,
    fontFamily: tokens.font.sans,
    fontSize: tokens.type.subtitle.size,
    lineHeight: tokens.type.subtitle.lineHeight,
  },
  logo: { marginTop: tokens.space.xxl + tokens.space.md },
  title: {
    color: tokens.paywall.color.title,
    fontFamily: tokens.font.serif,
    fontSize: tokens.paywall.type.headline.size,
    lineHeight: tokens.paywall.type.headline.lineHeight,
    marginTop: tokens.space.xxl + tokens.space.xs,
  },
  subtitle: {
    color: tokens.paywall.color.muted,
    fontFamily: tokens.font.sansLight,
    fontSize: tokens.type.body.size,
    lineHeight: tokens.type.body.lineHeight,
    marginTop: tokens.space.lg,
  },
  features: { marginTop: tokens.space.xxl + tokens.space.md },
  featureRow: {
    borderBottomColor: tokens.paywall.color.featureRule,
    borderBottomWidth: 1,
    flexDirection: "row",
    gap: tokens.space.lg,
    paddingVertical: tokens.space.lg,
  },
  check: {
    color: tokens.paywall.color.check,
    fontFamily: tokens.font.sans,
    fontSize: tokens.type.body.size,
    marginTop: tokens.space.xs,
  },
  featureText: { flex: 1 },
  featureTitle: {
    color: tokens.paywall.color.title,
    fontFamily: tokens.font.serif,
    fontSize: tokens.paywall.type.feature.size,
    lineHeight: tokens.paywall.type.feature.lineHeight,
  },
  featureSubtitle: {
    color: tokens.paywall.color.mutedDeep,
    fontFamily: tokens.font.sansLight,
    fontSize: tokens.type.caption.size,
    lineHeight: tokens.type.caption.lineHeight,
    marginTop: tokens.space.xs,
  },
  // Dos planes (pendiente de Claude Design, regla dura #1): cada tarjeta es la
  // tarjeta de precio del prototipo; la elegida lleva su borde y fondo dorados,
  // la otra solo la línea de los beneficios.
  plans: { gap: tokens.space.md, marginTop: tokens.space.xxl + tokens.space.sm },
  planCard: {
    borderColor: tokens.paywall.color.featureRule,
    borderRadius: tokens.radius.xl,
    borderWidth: 1,
    gap: tokens.space.sm,
    padding: tokens.space.xl,
  },
  planCardSelected: {
    backgroundColor: tokens.paywall.color.priceFill,
    borderColor: tokens.paywall.color.priceBorder,
  },
  planHeader: { alignItems: "center", flexDirection: "row", flexWrap: "wrap", gap: tokens.space.sm },
  planLabel: {
    color: tokens.paywall.color.title,
    fontFamily: tokens.font.sans,
    fontSize: tokens.type.label.size,
  },
  planBadge: {
    color: tokens.paywall.color.check,
    fontFamily: tokens.font.sansMedium,
    fontSize: tokens.type.overline.size,
    letterSpacing: tokens.type.overline.letterSpacing,
  },
  planPriceRow: { alignItems: "baseline", flexDirection: "row", gap: tokens.space.sm },
  planTrial: {
    color: tokens.paywall.color.muted,
    fontFamily: tokens.font.sansLight,
    fontSize: tokens.type.caption.size,
    lineHeight: tokens.type.caption.lineHeight,
  },
  price: {
    color: tokens.paywall.color.title,
    fontFamily: tokens.font.serif,
    fontSize: tokens.paywall.type.price.size,
    lineHeight: tokens.paywall.type.price.lineHeight,
  },
  priceHint: {
    color: tokens.paywall.color.muted,
    fontFamily: tokens.font.sansLight,
    fontSize: tokens.type.bodySm.size,
  },
  cta: {
    backgroundColor: tokens.paywall.color.button,
    borderRadius: tokens.radius.lg,
    marginTop: tokens.space.lg,
    paddingVertical: tokens.space.lg + tokens.space.xs / 2,
  },
  ctaLabel: {
    color: tokens.paywall.color.buttonInk,
    fontFamily: tokens.font.sans,
    fontSize: tokens.type.label.size,
    textAlign: "center",
  },
  pressed: { opacity: tokens.opacity.pressed },
  busy: { opacity: tokens.opacity.imageMuted },
  offerStatus: { marginTop: tokens.space.lg },
  skip: { marginTop: tokens.space.md, paddingVertical: tokens.space.lg },
  skipLabel: {
    color: tokens.paywall.color.skip,
    fontFamily: tokens.font.sansLight,
    fontSize: tokens.type.bodySm.size,
    textAlign: "center",
  },
  notice: {
    color: tokens.paywall.color.muted,
    fontFamily: tokens.font.sansLight,
    fontSize: tokens.type.caption.size,
    lineHeight: tokens.type.caption.lineHeight,
    marginTop: tokens.space.sm,
    textAlign: "center",
  },
  legalLinks: { flexDirection: "row", gap: tokens.space.xs, justifyContent: "center" },
  legalLink: { color: tokens.paywall.color.skip, textDecorationLine: "underline" },
  legal: {
    color: tokens.paywall.color.legal,
    fontFamily: tokens.font.sansLight,
    fontSize: tokens.type.overline.size,
    lineHeight: tokens.type.caption.lineHeight,
    marginTop: tokens.space.lg,
    textAlign: "center",
  },
});
