import React, { useEffect, useState } from "react";
import { Alert, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from "react-native";
import * as WebBrowser from "expo-web-browser";
import Constants from "expo-constants";
import { Button } from "@/components/ui";
import { ApiError, api } from "@/lib/api";
import { SITE_URL } from "@/lib/config";
import { loadPushPrefs, registerPush, type PushPrefs } from "@/lib/push";
import { C, PAD } from "@/lib/theme";
import type { User } from "@/lib/types";
import { useAuth } from "@/store/auth";

interface AuthResult {
  user: User;
  accessToken: string;
  refreshToken?: string;
}

export default function Account() {
  const user = useAuth((s) => s.user);
  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: C.bg }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <ScrollView contentContainerStyle={{ padding: PAD, gap: 24, paddingBottom: 48 }} keyboardShouldPersistTaps="handled">
        {user ? <SignedIn user={user} /> : <SignInForm />}
        <Notifications />
        <Links />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function SignInForm() {
  const signIn = useAuth((s) => s.signIn);
  const [mode, setMode] = useState<"in" | "up">("in");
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
      if (!d.refreshToken) throw new Error("Sign-in didn’t finish. Please try again.");
      await signIn({ user: d.user, accessToken: d.accessToken, refreshToken: d.refreshToken });
      if (mode === "up") Alert.alert("Welcome to Influence TV", "Check your email for a link to confirm your address.");
    } catch (err) {
      if (err instanceof ApiError && err.status === 403) setNote(err.message);
      else setError(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={styles.card}>
      <Text style={styles.h1}>{mode === "in" ? "Sign in" : "Create your free account"}</Text>
      <Text style={styles.p}>Watching is free without an account. Sign in to keep your place across your phone, TV and the website.</Text>
      {mode === "up" && (
        <TextInput style={styles.input} placeholder="Your name" placeholderTextColor={C.faint} value={name} onChangeText={setName} autoComplete="name" />
      )}
      <TextInput
        style={styles.input}
        placeholder="Email"
        placeholderTextColor={C.faint}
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
        placeholderTextColor={C.faint}
        value={password}
        onChangeText={setPassword}
        secureTextEntry
        autoComplete={mode === "in" ? "current-password" : "new-password"}
        textContentType={mode === "in" ? "password" : "newPassword"}
        onSubmitEditing={submit}
      />
      {error ? <Text style={styles.error}>{error}</Text> : null}
      {note ? <Text style={styles.note}>{note}</Text> : null}
      <Button label={busy ? "One moment…" : mode === "in" ? "Sign in" : "Create account"} onPress={submit} disabled={busy || !email || !password} />
      <View style={styles.rowBetween}>
        <Pressable onPress={() => setMode(mode === "in" ? "up" : "in")} hitSlop={8}>
          <Text style={styles.link}>{mode === "in" ? "New here? Create an account" : "Have an account? Sign in"}</Text>
        </Pressable>
        {mode === "in" ? (
          <Pressable onPress={() => void WebBrowser.openBrowserAsync(`${SITE_URL}/forgot-password`)} hitSlop={8}>
            <Text style={styles.link}>Forgot password?</Text>
          </Pressable>
        ) : null}
      </View>
      <Text style={styles.small}>Signed up with Google on the website? Use “Forgot password?” to set a password for the app.</Text>
    </View>
  );
}

function SignedIn({ user }: { user: User }) {
  const signOut = useAuth((s) => s.signOut);
  const refreshToken = useAuth((s) => s.refreshToken);
  const [closing, setClosing] = useState(false);
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);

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

  return (
    <View style={styles.card}>
      <Text style={styles.h1}>{user.display_name || "Your account"}</Text>
      <Text style={styles.p}>{user.email}</Text>
      <Button kind="secondary" label="Manage account on the website" onPress={() => void WebBrowser.openBrowserAsync(`${SITE_URL}/account`)} />
      <Button kind="secondary" label="Sign out" onPress={() => void logout()} />
      {!closing ? (
        <Pressable onPress={() => setClosing(true)} hitSlop={8}>
          <Text style={[styles.link, { color: C.live }]}>Delete my account</Text>
        </Pressable>
      ) : (
        <View style={{ gap: 10 }}>
          <Text style={styles.p}>This removes your account, name and email for good. Enter your password to confirm.</Text>
          <TextInput style={styles.input} placeholder="Password" placeholderTextColor={C.faint} secureTextEntry value={password} onChangeText={setPassword} />
          {error ? <Text style={styles.error}>{error}</Text> : null}
          <View style={{ flexDirection: "row", gap: 10 }}>
            <Button kind="secondary" label="Keep my account" onPress={() => setClosing(false)} style={{ flex: 1 }} />
            <Button
              label="Delete"
              onPress={() =>
                Alert.alert("Delete your account?", "This can’t be undone.", [
                  { text: "Cancel", style: "cancel" },
                  { text: "Delete", style: "destructive", onPress: () => void closeAccount() },
                ])
              }
              style={{ flex: 1, backgroundColor: C.live }}
            />
          </View>
        </View>
      )}
    </View>
  );
}

function Notifications() {
  const [prefs, setPrefs] = useState<PushPrefs | null>(null);
  useEffect(() => {
    void loadPushPrefs().then(setPrefs);
  }, []);
  if (!prefs) return null;
  const change = (p: PushPrefs) => {
    setPrefs(p);
    void registerPush(p);
  };
  return (
    <View style={styles.card}>
      <Text style={styles.h2}>Notifications</Text>
      <View style={styles.rowBetween}>
        <Text style={styles.p}>When a channel goes live</Text>
        <Switch value={prefs.live} onValueChange={(live) => change({ ...prefs, live })} trackColor={{ true: C.accent }} />
      </View>
      <View style={styles.rowBetween}>
        <Text style={styles.p}>New episodes of shows</Text>
        <Switch value={prefs.episodes} onValueChange={(episodes) => change({ ...prefs, episodes })} trackColor={{ true: C.accent }} />
      </View>
    </View>
  );
}

function Links() {
  const open = (path: string) => void WebBrowser.openBrowserAsync(`${SITE_URL}${path}`);
  return (
    <View style={styles.card}>
      <Pressable onPress={() => open("/partners")}>
        <Text style={styles.link}>Start your own channel</Text>
      </Pressable>
      <Pressable onPress={() => open("/advertise")}>
        <Text style={styles.link}>Advertise on Influence TV</Text>
      </Pressable>
      <Pressable onPress={() => open("/terms")}>
        <Text style={styles.link}>Terms of use</Text>
      </Pressable>
      <Pressable onPress={() => open("/privacy")}>
        <Text style={styles.link}>Privacy policy</Text>
      </Pressable>
      <Text style={styles.small}>Version {Constants.expoConfig?.version ?? "1.0.0"}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: C.surface, borderRadius: 12, padding: PAD, gap: 12 },
  h1: { color: C.text, fontSize: 22, fontWeight: "800" },
  h2: { color: C.text, fontSize: 17, fontWeight: "800" },
  p: { color: C.muted, fontSize: 15, lineHeight: 21, flexShrink: 1 },
  small: { color: C.faint, fontSize: 12, lineHeight: 17 },
  input: { backgroundColor: C.surface2, color: C.text, borderRadius: 8, paddingHorizontal: 14, paddingVertical: 12, fontSize: 16, borderWidth: 1, borderColor: C.border },
  error: { color: C.live, fontSize: 14 },
  note: { color: C.gold, fontSize: 14 },
  link: { color: C.cyan, fontSize: 15, fontWeight: "600" },
  rowBetween: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 12 },
});
