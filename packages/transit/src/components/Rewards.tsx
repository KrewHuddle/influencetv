import React, { useState } from "react";
import { Alert, StyleSheet, Text, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { api } from "@/lib/api";
import { AdNotWatched, adsAvailable } from "@/lib/ads";
import { earnCoinsWithAd } from "@/lib/unlock";
import { C, F, R } from "@/lib/theme";
import { useWallet } from "@/store/wallet";
import { Button, text } from "./ui";

const FALLBACK_DAYS = [5, 5, 10, 10, 15, 15, 30];

/** Free coins: the 7-day check-in streak and rewarded ads. */
export function Rewards({ userId, onChange }: { userId: string; onChange?: () => void }) {
  const { wallet, config, refresh, set } = useWallet();
  const [busy, setBusy] = useState<"checkin" | "ad" | null>(null);

  const check = wallet?.checkIn;
  const days = check?.coins ?? config?.checkInCoins ?? FALLBACK_DAYS;
  const done = check?.daysDone ?? 0;
  const today = check?.nextDay ?? null; // null once today's is claimed
  const adCoins = wallet?.adRewardCoins ?? config?.adRewardCoins ?? 10;
  const adsLeft = wallet?.adRewardsLeft ?? 0;

  const checkIn = async () => {
    setBusy("checkin");
    try {
      const r = await api.post<{ given: number }>("/api/transit/me/daily-bonus");
      await refresh();
      onChange?.();
      if (r.given) Alert.alert("Checked in", `+${r.given} coins. Come back tomorrow to keep your streak going.`);
    } catch (e) {
      Alert.alert("Couldn't check in", e instanceof Error ? e.message : "Try again.");
    } finally {
      setBusy(null);
    }
  };

  const watchAd = async () => {
    setBusy("ad");
    try {
      const r = await earnCoinsWithAd(userId);
      set({ coins: r.coins });
      await refresh();
      onChange?.();
    } catch (e) {
      if (e instanceof AdNotWatched) Alert.alert("Ad not finished", e.message);
      else Alert.alert("No coins this time", e instanceof Error ? e.message : "Try again in a minute.");
    } finally {
      setBusy(null);
    }
  };

  return (
    <View style={styles.card}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Ionicons name="gift" size={20} color={C.amber} />
        <Text style={text.heading}>Free coins</Text>
      </View>

      <Text style={[text.muted, { marginTop: 10 }]}>Daily check-in</Text>
      <View style={styles.days}>
        {days.map((coins, i) => {
          const day = i + 1;
          const claimed = day <= done;
          const isToday = today === day;
          return (
            <View key={day} style={[styles.day, claimed && styles.dayDone, isToday && styles.dayToday]}>
              <Text style={[styles.dayCoins, claimed && { color: C.onAmber }]}>{claimed ? "✓" : `+${coins}`}</Text>
              <Text style={[styles.dayLabel, claimed && { color: C.onAmber }]}>Day {day}</Text>
            </View>
          );
        })}
      </View>
      {today ? (
        <Button label={`Check in: +${days[today - 1]} coins`} icon="calendar" onPress={checkIn} busy={busy === "checkin"} />
      ) : (
        <Text style={text.caption}>Checked in today. Come back tomorrow; miss a day and the streak starts over.</Text>
      )}

      {adsAvailable() ? (
        <>
          <View style={styles.divider} />
          <Button
            kind="quiet"
            label={adsLeft > 0 ? `Watch an ad: +${adCoins} coins` : "No more ad coins today"}
            icon="play-circle"
            onPress={watchAd}
            disabled={adsLeft <= 0}
            busy={busy === "ad"}
          />
          <Text style={[text.caption, { textAlign: "center", marginTop: 6 }]}>
            {adsLeft > 0 ? `${adsLeft} ads left today` : "Ad coins reset tomorrow."}
          </Text>
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderWidth: 1, borderColor: C.line, borderRadius: R.md, padding: 16, backgroundColor: C.raised, gap: 10 },
  days: { flexDirection: "row", gap: 6 },
  day: { flex: 1, alignItems: "center", paddingVertical: 8, borderRadius: R.sm, borderWidth: 1, borderColor: C.line, backgroundColor: C.bg },
  dayDone: { backgroundColor: C.amber, borderColor: C.amber },
  dayToday: { borderColor: C.amber, borderWidth: 2 },
  dayCoins: { fontFamily: F.title, fontSize: 13, color: C.amber },
  dayLabel: { fontFamily: F.medium, fontSize: 10, color: C.muted, marginTop: 2 },
  divider: { height: 1, backgroundColor: C.line, marginVertical: 4 },
});
