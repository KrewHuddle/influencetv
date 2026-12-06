import React, { useCallback, useEffect, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import type { StackScreenProps } from "@react-navigation/stack";
import QRCode from "react-native-qrcode-svg";
import type { RootStackParamList } from "../navigation/RootNavigator";
import { Button } from "../components/Button";
import { api } from "../lib/api";
import { ACTIVATE_URL, COLORS } from "../lib/constants";
import { useAuthStore, type TVUser } from "../store/authStore";

type Props = StackScreenProps<RootStackParamList, "CodeLogin">;

interface GenResponse {
  code: string;
  deviceId: string;
  expiresAt: string;
}
interface PollResponse {
  status?: "pending";
  accessToken?: string;
  refreshToken?: string;
  user?: TVUser;
}

const POLL_MS = 3000;
const REFRESH_MS = 9 * 60 * 1000; // codes expire after 10 minutes

export function CodeLoginScreen({ navigation }: Props) {
  const setAuth = useAuthStore((s) => s.setAuth);
  const [code, setCode] = useState("");
  const [deviceId, setDeviceId] = useState("");
  const [error, setError] = useState(false);

  const generate = useCallback(async () => {
    try {
      const res = await api.post<GenResponse>("/api/auth/tv-code/generate", {});
      setCode(res.code);
      setDeviceId(res.deviceId);
      setError(false);
    } catch {
      setError(true);
    }
  }, []);

  useEffect(() => {
    void generate();
    const refresh = setInterval(() => void generate(), REFRESH_MS);
    return () => clearInterval(refresh);
  }, [generate]);

  useEffect(() => {
    if (!deviceId) return;
    let done = false;
    const timer = setInterval(async () => {
      try {
        const res = await api.get<PollResponse>(`/api/auth/tv-code/poll/${deviceId}`);
        if (!done && res.accessToken && res.refreshToken && res.user) {
          done = true;
          clearInterval(timer);
          setAuth(res.user, res.accessToken, res.refreshToken);
          navigation.goBack();
        }
      } catch {
        /* keep polling */
      }
    }, POLL_MS);
    return () => {
      done = true;
      clearInterval(timer);
    };
  }, [deviceId, setAuth, navigation]);

  if (error && !code) {
    return (
      <View style={[styles.container, styles.column]}>
        <Text style={styles.heading}>Couldn\u2019t get a sign-in code</Text>
        <Text style={styles.hint}>Check your internet connection and try again.</Text>
        <View style={styles.actions}>
          <Button primary hasTVPreferredFocus label="Try Again" onSelect={() => void generate()} />
          <Button label="Go Back" onSelect={() => navigation.goBack()} />
        </View>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <View style={styles.left}>
        <Text style={styles.heading}>Sign in on your phone</Text>
        <Text style={styles.hint}>
          1. Go to {ACTIVATE_URL.replace("https://", "")} or scan the code
        </Text>
        <Text style={styles.hint}>2. Enter this code</Text>
        <Text style={styles.code}>{code ? code.split("").join(" ") : "\u2026"}</Text>
        <Text style={styles.waiting}>This screen updates by itself once you\u2019re signed in.</Text>
        <View style={styles.actions}>
          <Button hasTVPreferredFocus label="Cancel" onSelect={() => navigation.goBack()} />
        </View>
      </View>
      <View style={styles.qr}>
        {code ? (
          <QRCode
            value={`${ACTIVATE_URL}?code=${code}`}
            size={260}
            // Dark-on-light with a quiet zone: phone cameras read this far more reliably.
            backgroundColor="#FFFFFF"
            color="#000000"
            quietZone={16}
          />
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: COLORS.black,
    gap: 80,
    paddingHorizontal: 80,
  },
  column: { flexDirection: "column", gap: 14 },
  left: { gap: 12 },
  qr: { borderRadius: 4, overflow: "hidden" },
  heading: { color: COLORS.white, fontSize: 40, fontWeight: "800", marginBottom: 8 },
  code: {
    color: COLORS.accent,
    fontSize: 80,
    fontWeight: "800",
    letterSpacing: 8,
    fontVariant: ["tabular-nums"],
  },
  hint: { color: COLORS.textSecondary, fontSize: 24 },
  waiting: { color: COLORS.textMuted, fontSize: 20 },
  actions: { flexDirection: "row", gap: 16, marginTop: 20 },
});
