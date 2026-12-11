import React, { useEffect, useState } from "react";
import { Alert, Platform, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { router } from "expo-router";
import Ionicons from "@expo/vector-icons/Ionicons";
import { Button, Coin, CoinCount, text } from "@/components/ui";
import { PurchaseCancelled, buyCoins, buyPass, buysInBrowser, purchasesAvailable, restorePurchases, storePrices } from "@/lib/purchases";
import { C, F, PAD, R } from "@/lib/theme";
import { dollars } from "@/lib/types";
import { useAuth } from "@/store/auth";
import { hasPass, useWallet } from "@/store/wallet";

/** Coins & Pass: buy coins, get or check the Transit Pass, restore purchases. */
export default function WalletScreen() {
  const user = useAuth((s) => s.user);
  const { config, wallet, loadConfig, refresh } = useWallet();
  const [prices, setPrices] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    void refresh();
    void loadConfig().then(async (c) => {
      if (c) setPrices(await storePrices(c.coinPacks.map((p) => p.storeProductId), Object.values(c.pass).map((p) => p.storeProductId)));
    });
  }, [loadConfig, refresh]);

  if (!user) {
    return (
      <View style={styles.signedOut}>
        <Text style={text.title}>Sign in first</Text>
        <Text style={[text.muted, { textAlign: "center" }]}>Coins and the Transit Pass belong to your account, so they follow you everywhere.</Text>
        <Button
          label="Sign in or create an account"
          onPress={() => {
            router.back();
            router.push("/me");
          }}
        />
      </View>
    );
  }

  const run = async (key: string, fn: () => Promise<void>, done: string) => {
    setBusy(key);
    try {
      await fn();
      for (let i = 0; i < 8; i++) {
        await new Promise((r) => setTimeout(r, 1500));
        await refresh();
      }
      if (!buysInBrowser) Alert.alert("Thank you", done);
    } catch (e) {
      if (!(e instanceof PurchaseCancelled)) Alert.alert("Purchase didn't go through", e instanceof Error ? e.message : "Try again.");
    } finally {
      setBusy(null);
    }
  };

  const pass = hasPass(wallet) ? wallet!.pass! : null;

  return (
    <ScrollView style={{ flex: 1, backgroundColor: C.bg }} contentContainerStyle={{ padding: PAD, gap: 16, paddingBottom: 48 }}>
      <View style={styles.row}>
        <Text style={text.muted}>Your balance</Text>
        <CoinCount coins={wallet?.coins ?? 0} />
      </View>

      <View style={styles.card}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Ionicons name="infinite" size={22} color={C.teal} />
          <Text style={text.heading}>Transit Pass</Text>
        </View>
        {pass ? (
          <Text style={[text.body, { color: C.teal }]}>
            You have the {pass.plan} pass. It {pass.cancel_at_period_end ? "ends" : "renews"} on {new Date(pass.current_period_end).toLocaleDateString()}.
          </Text>
        ) : (
          <>
            <Text style={text.muted}>Every episode of every show, no ads. Renews automatically; cancel anytime in your {Platform.OS === "ios" ? "Apple ID" : Platform.OS === "android" ? "Google Play" : "account"} settings.</Text>
            {config
              ? (["weekly", "monthly", "yearly"] as const).map((plan) => (
                  <Pressable
                    key={plan}
                    disabled={!!busy || !purchasesAvailable()}
                    onPress={() =>
                      void run(plan, () => buyPass(buysInBrowser ? plan : config.pass[plan].storeProductId), "Your Transit Pass is on. Enjoy every episode.")
                    }
                    style={({ pressed }) => [styles.item, pressed && { opacity: 0.8 }]}
                    accessibilityRole="button"
                  >
                    <Text style={styles.itemName}>{plan === "weekly" ? "Weekly" : plan === "monthly" ? "Monthly" : "Yearly · best value"}</Text>
                    <Text style={styles.itemPrice}>
                      {busy === plan ? "…" : `${prices[config.pass[plan].storeProductId] ?? dollars(config.pass[plan].cents)} / ${plan === "weekly" ? "week" : plan === "monthly" ? "month" : "year"}`}
                    </Text>
                  </Pressable>
                ))
              : null}
          </>
        )}
      </View>

      <View style={styles.card}>
        <Text style={text.heading}>Coins</Text>
        <Text style={text.muted}>Unlock single episodes. Coins never expire.</Text>
        {(config?.coinPacks ?? []).map((p) => (
          <Pressable
            key={p.id}
            disabled={!!busy || !purchasesAvailable()}
            onPress={() => void run(p.id, () => buyCoins(buysInBrowser ? p.id : p.storeProductId), `${(p.coins + p.bonus).toLocaleString()} coins are in your wallet.`)}
            style={({ pressed }) => [styles.item, pressed && { opacity: 0.8 }]}
            accessibilityRole="button"
          >
            <View style={{ flexDirection: "row", alignItems: "center", gap: 10, flex: 1 }}>
              <Coin size={20} />
              <View>
                <Text style={styles.itemName}>{(p.coins + p.bonus).toLocaleString()} coins</Text>
                {p.bonus ? <Text style={[text.caption, { color: C.teal }]}>includes {p.bonus} bonus</Text> : null}
              </View>
            </View>
            <Text style={styles.itemPrice}>{busy === p.id ? "…" : prices[p.storeProductId] ?? dollars(p.cents)}</Text>
          </Pressable>
        ))}
        {!purchasesAvailable() ? <Text style={text.caption}>Purchases aren't switched on in this build yet.</Text> : null}
      </View>

      {!buysInBrowser ? (
        <Button
          kind="quiet"
          label="Restore purchases"
          busy={busy === "restore"}
          onPress={() => void run("restore", restorePurchases, "If you had a Transit Pass on this store account, it's back.")}
        />
      ) : null}
      <Text style={[text.caption, { textAlign: "center" }]}>
        {buysInBrowser ? "Payments are handled securely by Stripe." : `Charged to your ${Platform.OS === "ios" ? "Apple" : "Google Play"} account.`}
      </Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  signedOut: { flex: 1, backgroundColor: C.bg, alignItems: "center", justifyContent: "center", padding: PAD * 2, gap: 14 },
  row: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  card: { backgroundColor: C.raised, borderRadius: R.lg, padding: PAD, gap: 10, borderWidth: 1, borderColor: C.line },
  item: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", borderWidth: 1, borderColor: C.line, borderRadius: R.md, padding: 14, backgroundColor: C.bg },
  itemName: { fontFamily: F.strong, fontSize: 16, color: C.ink },
  itemPrice: { fontFamily: F.title, fontSize: 16, color: C.amber },
});
