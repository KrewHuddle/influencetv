import React, { useCallback, useState } from "react";
import { Alert, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { router, useFocusEffect } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import Constants from "expo-constants";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Button, Coin, text } from "@/components/ui";
import { ApiError, api } from "@/lib/api";
import { INFLUENCE_SITE_URL, SITE_URL } from "@/lib/config";
import { C, F, PAD, R } from "@/lib/theme";
import type { User } from "@/lib/types";
import { useAuth } from "@/store/auth";
import { hasPass, useWallet } from "@/store/wallet";

interface AuthResult {
  user: User;
  accessToken: string;
  refreshToken?: string;
}

export default function Me() {
  const insets = useSafeAreaInsets();
  const user = useAuth((s) => s.user);
  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: C.bg }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <ScrollView contentContainerStyle={{ padding: PAD, paddingTop: insets.top + PAD, gap: 20, paddingBottom: 48 }} keyboardShouldPersistTaps="handled">
        {user ? <SignedIn user={user} /> : <SignInForm />}
        <Links />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function SignInForm() {
  const signIn = useAuth((s) => s.signIn);
  const [mode, setMode] = useState<"in" | "up">("up");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const submit = async () => {
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      const d =
        mode === "in"
          ? await api.post<AuthResult>("/api/auth/login", { email: email.trim(), password })
          : await api.post<AuthResult>("/api/auth/register", { email: email.trim(), password, displayName: name.trim() || undefined });
      if (!d.refreshToken) throw new Error("Sign-in didn't finish. Please try again.");
      await signIn({ user: d.user, accessToken: d.accessToken, refreshToken: d.refreshToken });
      if (mode === "up") Alert.alert("Welcome to Transit TV", "Check your email for a link to confirm your address.");
    } catch (err) {
      if (err instanceof ApiError && err.status === 403) setNote(err.message);
      else setError(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={styles.card}>
      <Text style={text.title}>{mode === "in" ? "Welcome back" : "Ride along"}</Text>
      <Text style={text.muted}>
        A free account keeps your coins, unlocked episodes and Transit Pass on every phone and the website. Already on Influence TV? Use that
        account.
      </Text>
      {mode === "up" && (
        <TextInput style={styles.input} placeholder="Your name" placeholderTextColor={C.muted} value={name} onChangeText={setName} autoComplete="name" />
      )}
      <TextInput
        style={styles.input}
        placeholder="Email"
        placeholderTextColor={C.muted}
        value={email}
        onChangeText={setEmail}
        autoCapitalize="none"
        autoComplete="email"
        keyboardType="email-address"
        textContentType="emailAddress"
      />
      <TextInput
        style={styles.input}
        placeholder="Password"
        placeholderTextColor={C.muted}
        value={password}
        onChangeText={setPassword}
        secureTextEntry
        autoComplete={mode === "in" ? "current-password" : "new-password"}
        textContentType={mode === "in" ? "password" : "newPassword"}
        onSubmitEditing={submit}
      />
      {mode === "up" ? <Text style={text.caption}>At least 8 characters, with a capital letter and a number.</Text> : null}
      {error ? <Text style={styles.error}>{error}</Text> : null}
      {note ? <Text style={[text.muted, { color: C.amber }]}>{note}</Text> : null}
      <Button label={busy ? "One moment…" : mode === "in" ? "Sign in" : "Create free account"} onPress={submit} disabled={busy || !email || !password} />
      <View style={[styles.row, { flexWrap: "wrap" }]}>
        <Pressable onPress={() => setMode(mode === "in" ? "up" : "in")} hitSlop={8}>
          <Text style={styles.link}>{mode === "in" ? "New here? Create an account" : "Have an account? Sign in"}</Text>
        </Pressable>
        {mode === "in" ? (
          <Pressable onPress={() => void WebBrowser.openBrowserAsync(`${INFLUENCE_SITE_URL}/forgot-password`)} hitSlop={8}>
            <Text style={styles.link}>Forgot password?</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

interface LedgerRow {
  id: string;
  delta: number;
  reason: string;
  note: string | null;
  created_at: string;
  episode_title: string | null;
}

const REASON: Record<string, string> = {
  purchase: "Bought coins",
  unlock: "Unlocked",
  daily_bonus: "Daily bonus",
  grant: "Gift from Transit TV",
  refund: "Refund",
};

function SignedIn({ user }: { user: User }) {
  const signOut = useAuth((s) => s.signOut);
  const refreshToken = useAuth((s) => s.refreshToken);
  const { wallet, config, refresh } = useWallet();
  const [history, setHistory] = useState<LedgerRow[]>([]);
  const [claiming, setClaiming] = useState(false);
  const [closing, setClosing] = useState(false);
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);

  useFocusEffect(
    useCallback(() => {
      void refresh();
      void api.get<LedgerRow[]>("/api/transit/me/history").then(setHistory).catch(() => undefined);
    }, [refresh])
  );

  const claim = async () => {
    setClaiming(true);
    try {
      const r = await api.post<{ given: number }>("/api/transit/me/daily-bonus");
      await refresh();
      void api.get<LedgerRow[]>("/api/transit/me/history").then(setHistory);
      if (r.given) Alert.alert("Daily bonus", `+${r.given} coins. Come back tomorrow for more.`);
    } finally {
      setClaiming(false);
    }
  };

  const logout = async () => {
    try {
      await api.post("/api/auth/logout", { refreshToken });
    } catch {
      /* signed out here either way */
    }
    await signOut();
  };

  const closeAccount = async () => {
    setError(null);
    try {
      await api.del("/api/users/me", { password });
      await signOut();
      Alert.alert("Account closed", "Your account and sign-in details have been removed.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
    }
  };

  const pass = hasPass(wallet) ? wallet!.pass! : null;

  return (
    <>
      <View>
        <Text style={text.overline}>SIGNED IN AS</Text>
        <Text style={[text.title, { marginTop: 4 }]}>{user.display_name || user.email}</Text>
      </View>

      <View style={styles.card}>
        <View style={styles.row}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
            <Coin size={28} />
            <View>
              <Text style={styles.big}>{(wallet?.coins ?? 0).toLocaleString()}</Text>
              <Text style={text.caption}>coins</Text>
            </View>
          </View>
          <Button label="Get coins" onPress={() => router.push("/wallet")} style={{ minHeight: 40, paddingHorizontal: 16 }} />
        </View>
        {wallet?.bonusAvailable ? (
          <Button kind="quiet" label={`Claim today's ${config?.dailyBonusCoins ?? 10} free coins`} icon="gift" onPress={claim} busy={claiming} />
        ) : (
          <Text style={text.caption}>Today's bonus is claimed. More tomorrow.</Text>
        )}
        <View style={styles.divider} />
        <Text style={text.heading}>Transit Pass</Text>
        {pass ? (
          <Text style={[text.muted, { color: C.teal }]}>
            {pass.plan === "weekly" ? "Weekly" : "Monthly"} pass · {pass.cancel_at_period_end ? "ends" : "renews"} {new Date(pass.current_period_end).toLocaleDateString()}
          </Text>
        ) : (
          <Text style={text.muted}>Every episode, no ads. From the Coins & Pass screen.</Text>
        )}
      </View>

      {history.length ? (
        <View style={styles.card}>
          <Text style={text.heading}>Coin activity</Text>
          {history.slice(0, 15).map((h) => (
            <View key={h.id} style={styles.row}>
              <View style={{ flex: 1 }}>
                <Text style={[text.body, { fontSize: 14 }]} numberOfLines={1}>
                  {REASON[h.reason] ?? h.reason}
                  {h.episode_title ? `: ${h.episode_title}` : ""}
                </Text>
                <Text style={text.caption}>{new Date(h.created_at).toLocaleDateString()}</Text>
              </View>
              <Text style={[styles.delta, { color: h.delta > 0 ? C.teal : C.muted }]}>
                {h.delta > 0 ? "+" : ""}
                {h.delta}
              </Text>
            </View>
          ))}
        </View>
      ) : null}

      <View style={styles.card}>
        <Button kind="quiet" label="Sign out" onPress={() => void logout()} />
        {!closing ? (
          <Pressable onPress={() => setClosing(true)} hitSlop={8}>
            <Text style={[styles.link, { color: C.danger }]}>Delete my account</Text>
          </Pressable>
        ) : (
          <View style={{ gap: 10 }}>
            <Text style={text.muted}>
              This removes your account everywhere (Transit TV and Influence TV), including unused coins. Enter your password to confirm.
            </Text>
            <TextInput style={styles.input} placeholder="Password" placeholderTextColor={C.muted} secureTextEntry value={password} onChangeText={setPassword} />
            {error ? <Text style={styles.error}>{error}</Text> : null}
            <View style={{ flexDirection: "row", gap: 10 }}>
              <Button kind="quiet" label="Keep it" onPress={() => setClosing(false)} style={{ flex: 1 }} />
              <Button
                kind="quiet"
                label="Delete"
                onPress={() =>
                  Alert.alert("Delete your account?", "This can't be undone.", [
                    { text: "Cancel", style: "cancel" },
                    { text: "Delete", style: "destructive", onPress: () => void closeAccount() },
                  ])
                }
                style={{ flex: 1, borderColor: C.danger }}
              />
            </View>
          </View>
        )}
      </View>
    </>
  );
}

function Links() {
  const open = (url: string) => void WebBrowser.openBrowserAsync(url);
  return (
    <View style={{ gap: 12, paddingHorizontal: 4 }}>
      <Pressable onPress={() => open(`${SITE_URL}/support`)}>
        <Text style={styles.link}>Help and support</Text>
      </Pressable>
      <Pressable onPress={() => open(`${INFLUENCE_SITE_URL}/terms`)}>
        <Text style={styles.link}>Terms of use</Text>
      </Pressable>
      <Pressable onPress={() => open(`${INFLUENCE_SITE_URL}/privacy`)}>
        <Text style={styles.link}>Privacy policy</Text>
      </Pressable>
      <Text style={text.caption}>Transit TV {Constants.expoConfig?.version ?? "1.0.0"} · from Influence TV Network</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: C.raised, borderRadius: R.lg, padding: PAD, gap: 12, borderWidth: 1, borderColor: C.line },
  input: { backgroundColor: C.bg, color: C.ink, borderRadius: R.md, paddingHorizontal: 14, paddingVertical: 12, fontSize: 16, fontFamily: F.body, borderWidth: 1, borderColor: C.line },
  error: { color: C.danger, fontFamily: F.medium, fontSize: 14 },
  link: { color: C.amber, fontFamily: F.strong, fontSize: 15 },
  row: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 12 },
  big: { fontFamily: F.display, fontSize: 28, color: C.ink },
  divider: { height: 1, backgroundColor: C.line, marginVertical: 4 },
  delta: { fontFamily: F.bold, fontSize: 15 },
});
