import React, { useEffect, useState } from "react";
import { Alert, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { router } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Ionicons from "@expo/vector-icons/Ionicons";
import { ApiError } from "@/lib/api";
import { adsAvailable, AdNotWatched } from "@/lib/ads";
import { PurchaseCancelled, buyCoins, buyPass, buysInBrowser, purchasesAvailable, storePrices } from "@/lib/purchases";
import { earnCoinsWithAd, unlockWithCoins } from "@/lib/unlock";
import { C, F, PAD, R } from "@/lib/theme";
import { dollars, type CoinPack } from "@/lib/types";
import { useAuth } from "@/store/auth";
import { useWallet } from "@/store/wallet";
import { Button, Coin, CoinCount, text } from "./ui";

interface Props {
  visible: boolean;
  videoId: string;
  episodeIndex: number | null;
  showTitle: string | null;
  price: number;
  onClose: () => void;
  onUnlocked: () => void;
}

/**
 * What to do when the next episode is locked. Honest and plain: the price in
 * coins, a free way (an ad), and the Pass. Nothing auto-renews without saying so.
 */
export function Paywall({ visible, videoId, episodeIndex, showTitle, price, onClose, onUnlocked }: Props) {
  const insets = useSafeAreaInsets();
  const user = useAuth((s) => s.user);
  const { config, wallet, loadConfig, refresh, set } = useWallet();
  const [step, setStep] = useState<"choose" | "coins">("choose");
  const [busy, setBusy] = useState<string | null>(null);
  const [prices, setPrices] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!visible) return;
    setStep("choose");
    void loadConfig().then(async (c) => {
      if (!c) return;
      setPrices(await storePrices(c.coinPacks.map((p) => p.storeProductId), Object.values(c.pass).map((p) => p.storeProductId)));
    });
    void refresh();
  }, [visible, loadConfig, refresh]);

  const coins = wallet?.coins ?? 0;
  const enough = coins >= price;
  const label = episodeIndex ? `Episode ${episodeIndex}` : "This episode";

  const fail = (e: unknown) => {
    if (e instanceof PurchaseCancelled || e instanceof AdNotWatched) {
      if (e instanceof AdNotWatched) Alert.alert("Ad not finished", e.message);
      return;
    }
    Alert.alert("Couldn't unlock", e instanceof Error ? e.message : "Something went wrong. Try again.");
  };

  const spend = async () => {
    setBusy("coins");
    try {
      const r = await unlockWithCoins(videoId);
      set({ coins: r.coins });
      onUnlocked();
    } catch (e) {
      if (e instanceof ApiError && e.code === "NOT_ENOUGH_COINS") setStep("coins");
      else fail(e);
    } finally {
      setBusy(null);
    }
  };

  // Each ad pays coins; once there are enough, the episode unlocks on its own.
  const watchAd = async () => {
    if (!user) return;
    setBusy("ad");
    try {
      const r = await earnCoinsWithAd(user.id);
      set({ coins: r.coins });
      void refresh();
      if (r.coins >= price) {
        const u = await unlockWithCoins(videoId);
        set({ coins: u.coins });
        onUnlocked();
      }
    } catch (e) {
      fail(e);
    } finally {
      setBusy(null);
    }
  };
  const adCoins = wallet?.adRewardCoins ?? config?.adRewardCoins ?? 10;
  const adsLeft = wallet?.adRewardsLeft ?? 0;
  const adsToGo = Math.max(1, Math.ceil((price - coins) / adCoins));

  // Store purchases land through the server a moment later: poll the wallet.
  const waitFor = async (ok: () => boolean) => {
    for (let i = 0; i < 10; i++) {
      await refresh();
      if (ok()) return true;
      await new Promise((r) => setTimeout(r, 1500));
    }
    return false;
  };

  const buyPack = async (p: CoinPack) => {
    setBusy(p.id);
    try {
      const before = useWallet.getState().wallet?.coins ?? 0;
      await buyCoins(buysInBrowser ? p.id : p.storeProductId);
      const landed = await waitFor(() => (useWallet.getState().wallet?.coins ?? 0) > before);
      if (!landed) {
        Alert.alert("Purchase received", "Your coins are on the way. They'll show up in a minute.");
        return;
      }
      if ((useWallet.getState().wallet?.coins ?? 0) >= price) setStep("choose");
    } catch (e) {
      fail(e);
    } finally {
      setBusy(null);
    }
  };

  const getPass = async (plan: "weekly" | "monthly" | "yearly") => {
    if (!config) return;
    setBusy(plan);
    try {
      await buyPass(buysInBrowser ? plan : config.pass[plan].storeProductId);
      const landed = await waitFor(() => !!useWallet.getState().wallet?.pass);
      if (landed) onUnlocked();
      else Alert.alert("Purchase received", "Your Transit Pass is turning on. Give it a minute.");
    } catch (e) {
      fail(e);
    } finally {
      setBusy(null);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel="Close" />
      <View style={[styles.sheet, { paddingBottom: insets.bottom + PAD }]}>
        <View style={styles.handle} />
        <View style={styles.head}>
          <View style={{ flex: 1 }}>
            <Text style={text.overline}>{(showTitle ?? "TRANSIT TV").toUpperCase()}</Text>
            <Text style={[text.title, { marginTop: 4 }]}>{step === "coins" ? "Get coins" : `${label} is locked`}</Text>
          </View>
          {user ? <CoinCount coins={coins} /> : null}
        </View>

        {!user ? (
          <View style={{ gap: 12 }}>
            <Text style={text.muted}>
              Sign in to unlock episodes with coins, or earn free coins by watching short ads. Your coins and unlocked episodes follow you to the website and any phone.
            </Text>
            <Button
              label="Sign in or create a free account"
              onPress={() => {
                onClose();
                router.push("/me");
              }}
            />
          </View>
        ) : step === "choose" ? (
          <ScrollView contentContainerStyle={{ gap: 12 }}>
            <Button
              label={enough ? `Unlock for ${price} coins` : `Get coins to unlock (${price})`}
              onPress={enough ? spend : () => setStep("coins")}
              busy={busy === "coins"}
              icon="lock-open"
            />
            {adsAvailable() && !enough ? (
              <View style={{ gap: 6 }}>
                <Button
                  kind="quiet"
                  label={adsLeft > 0 ? `Watch an ad: +${adCoins} coins` : "No more ad coins today"}
                  onPress={watchAd}
                  disabled={!wallet || adsLeft <= 0}
                  busy={busy === "ad"}
                  icon="play-circle"
                />
                <View style={styles.meter}>
                  <View style={[styles.meterFill, { width: `${Math.min(100, Math.round((coins / Math.max(1, price)) * 100))}%` }]} />
                </View>
                <Text style={[text.caption, { textAlign: "center" }]}>
                  {adsLeft > 0
                    ? `${coins} of ${price} coins · about ${adsToGo} more ${adsToGo === 1 ? "ad" : "ads"} unlocks it · ${adsLeft} ads left today`
                    : "Ad coins reset tomorrow. Check in daily for free coins too."}
                </Text>
              </View>
            ) : null}
            {config && purchasesAvailable() ? (
              <View style={styles.pass}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                  <Ionicons name="infinite" size={20} color={C.teal} />
                  <Text style={text.heading}>Transit Pass</Text>
                </View>
                <Text style={[text.muted, { marginTop: 4 }]}>Every episode of every show, no ads. Renews automatically; cancel anytime.</Text>
                <View style={{ flexDirection: "row", gap: 10, marginTop: 12 }}>
                  {(["weekly", "monthly", "yearly"] as const).map((plan) => (
                    <Pressable
                      key={plan}
                      onPress={() => void getPass(plan)}
                      disabled={!!busy}
                      style={({ pressed }) => [styles.planBox, pressed && { opacity: 0.8 }]}
                      accessibilityRole="button"
                    >
                      <Text style={styles.planName}>{plan === "weekly" ? "Week" : plan === "monthly" ? "Month" : "Year"}</Text>
                      <Text style={styles.planPrice}>{prices[config.pass[plan].storeProductId] ?? dollars(config.pass[plan].cents)}</Text>
                      <Text style={text.caption}>{plan === "yearly" ? "best value" : "renews"}</Text>
                    </Pressable>
                  ))}
                </View>
              </View>
            ) : null}
          </ScrollView>
        ) : (
          <ScrollView contentContainerStyle={{ gap: 10 }}>
            <Text style={text.muted}>
              {label} is {price} coins. You have {coins}. Coins never expire.
            </Text>
            {(config?.coinPacks ?? []).map((p) => (
              <Pressable
                key={p.id}
                onPress={() => void buyPack(p)}
                disabled={!!busy || !purchasesAvailable()}
                style={({ pressed }) => [styles.pack, pressed && { opacity: 0.8 }]}
                accessibilityRole="button"
                accessibilityLabel={`${p.coins + p.bonus} coins for ${prices[p.storeProductId] ?? dollars(p.cents)}`}
              >
                <Coin size={22} />
                <View style={{ flex: 1 }}>
                  <Text style={styles.packCoins}>{(p.coins + p.bonus).toLocaleString()} coins</Text>
                  {p.bonus ? <Text style={[text.caption, { color: C.teal }]}>includes {p.bonus} bonus</Text> : null}
                </View>
                <Text style={styles.packPrice}>{busy === p.id ? "…" : prices[p.storeProductId] ?? dollars(p.cents)}</Text>
              </Pressable>
            ))}
            {!purchasesAvailable() ? (
              <Text style={text.caption}>Buying coins isn't switched on in this build yet.</Text>
            ) : null}
            <Button kind="quiet" label="Back" onPress={() => setStep("choose")} />
          </ScrollView>
        )}
        {Platform.OS !== "web" && user ? (
          <Text style={[text.caption, { marginTop: 12, textAlign: "center" }]}>
            Purchases are charged to your {Platform.OS === "ios" ? "Apple" : "Google Play"} account.
          </Text>
        ) : null}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.5)" },
  sheet: { backgroundColor: C.raised, borderTopLeftRadius: R.lg, borderTopRightRadius: R.lg, padding: PAD, maxHeight: "85%" },
  handle: { alignSelf: "center", width: 40, height: 4, borderRadius: 2, backgroundColor: C.line, marginBottom: 12 },
  head: { flexDirection: "row", alignItems: "flex-start", gap: 12, marginBottom: 16 },
  pass: { borderWidth: 1, borderColor: C.line, borderRadius: R.md, padding: PAD, marginTop: 4 },
  planBox: { flex: 1, borderWidth: 1, borderColor: C.line, borderRadius: R.md, padding: 10, backgroundColor: C.bg },
  planName: { fontFamily: F.strong, fontSize: 14, color: C.ink },
  planPrice: { fontFamily: F.title, fontSize: 17, color: C.amber, marginTop: 4 },
  meter: { height: 6, borderRadius: 3, backgroundColor: C.line, overflow: "hidden" },
  meterFill: { height: 6, borderRadius: 3, backgroundColor: C.amber },
  pack: { flexDirection: "row", alignItems: "center", gap: 12, borderWidth: 1, borderColor: C.line, borderRadius: R.md, padding: 14, backgroundColor: C.bg },
  packCoins: { fontFamily: F.strong, fontSize: 16, color: C.ink },
  packPrice: { fontFamily: F.title, fontSize: 16, color: C.amber },
});
