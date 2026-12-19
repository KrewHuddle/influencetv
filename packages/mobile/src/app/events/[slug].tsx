import React, { useCallback, useEffect, useState } from "react";
import { Pressable, ScrollView, Share, StyleSheet, Text, View } from "react-native";
import { Stack, router, useLocalSearchParams } from "expo-router";
import { Image } from "expo-image";
import * as WebBrowser from "expo-web-browser";
import { Button, Kicker, Loading, Message, Scrim } from "@/components/ui";
import { api } from "@/lib/api";
import { SITE_URL } from "@/lib/config";
import { C, PAD } from "@/lib/theme";
import { useAuth } from "@/store/auth";

interface EventDetail {
  id: string;
  slug: string;
  title: string;
  tagline: string | null;
  description: string | null;
  coverUrl: string | null;
  startsAt: string;
  endsAt: string;
  phase: "upcoming" | "live" | "ended";
  rsvpCount: number;
  channelSlug: string | null;
  url: string;
  shareText: string;
  sellers: { id: string; name: string; avatarUrl: string | null; role: "host" | "guest"; blurb: string | null }[];
  runOfShow: { minute: number; title: string; note?: string }[];
}
interface EventProduct {
  id: string;
  title: string;
  thumbnailUrl: string | null;
  priceCents: number;
  bookId: string | null;
  note: string | null;
}
interface Resp {
  event: EventDetail;
  products: EventProduct[];
  rsvped: boolean;
}

const when = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { weekday: "long", month: "long", day: "numeric", hour: "numeric", minute: "2-digit" });
const clock = (iso: string, minute: number) =>
  new Date(+new Date(iso) + minute * 60_000).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });

function useCountdown(to: string | undefined): string | null {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  if (!to) return null;
  const s = Math.floor((+new Date(to) - now) / 1000);
  if (s <= 0) return null;
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const pad = (n: number) => String(n).padStart(2, "0");
  return d > 0 ? `${d}d ${pad(h)}h ${pad(m)}m` : `${pad(h)}:${pad(m)}:${pad(s % 60)}`;
}

/** A Haggle TV event (launch night, showcase): RSVP for reminders, watch live, share. */
export default function EventScreen() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  const user = useAuth((s) => s.user);
  const [data, setData] = useState<Resp | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const left = useCountdown(data?.event.phase === "upcoming" ? data.event.startsAt : undefined);

  const load = useCallback(() => {
    api
      .get<Resp>(`/api/events/${encodeURIComponent(slug)}`)
      .then(setData)
      .catch(() => undefined)
      .finally(() => setLoaded(true));
  }, [slug]);
  useEffect(load, [load, user?.id]);

  if (!loaded) return <Loading />;
  if (!data) return <Message title="Event not found" />;
  const { event: e, products, rsvped } = data;

  const rsvp = async () => {
    if (!user) {
      router.push("/account");
      return;
    }
    setBusy(true);
    try {
      const r = rsvped
        ? await api.del<{ rsvped: boolean; rsvpCount: number }>(`/api/events/${e.slug}/rsvp`)
        : await api.post<{ rsvped: boolean; rsvpCount: number }>(`/api/events/${e.slug}/rsvp`);
      setData({ ...data, rsvped: r.rsvped, event: { ...e, rsvpCount: r.rsvpCount } });
    } catch {
      /* leave it as it was */
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScrollView style={{ backgroundColor: C.bg }} contentContainerStyle={{ paddingBottom: 40 }}>
      <Stack.Screen options={{ title: "Event" }} />
      <View style={styles.hero}>
        {e.coverUrl ? <Image source={e.coverUrl} style={StyleSheet.absoluteFill} contentFit="cover" /> : null}
        <Scrim />
        <View style={{ padding: PAD }}>
          <Kicker color={e.phase === "live" ? C.live : C.cyan}>{e.phase === "live" ? "● LIVE NOW" : when(e.startsAt).toUpperCase()}</Kicker>
          <Text style={styles.title}>{e.title}</Text>
          {e.tagline ? <Text style={styles.tagline}>{e.tagline}</Text> : null}
        </View>
      </View>

      <View style={{ padding: PAD, gap: 12 }}>
        {left ? <Text style={styles.countdown}>Starts in {left}</Text> : null}
        {e.phase === "live" ? (
          <Button label="Watch live" onPress={() => router.push(`/live/${e.channelSlug ?? "haggle-tv"}`)} />
        ) : e.phase === "upcoming" ? (
          <Button
            label={user ? (rsvped ? "You're going · Cancel RSVP" : "RSVP free") : "Sign in to RSVP"}
            kind={rsvped ? "secondary" : "primary"}
            disabled={busy}
            onPress={() => void rsvp()}
          />
        ) : (
          <Text style={styles.desc}>This event has ended.</Text>
        )}
        {e.phase !== "ended" ? (
          <Text style={styles.small}>
            {e.rsvpCount ? `${e.rsvpCount} going · ` : ""}We'll remind you the day before, an hour before and when it starts.
          </Text>
        ) : null}
        <Button kind="secondary" label="Share" onPress={() => void Share.share({ message: e.shareText, url: e.url })} />

        {e.description ? <Text style={styles.desc}>{e.description}</Text> : null}

        {e.sellers.length ? <Text style={styles.h2}>Featuring</Text> : null}
        {e.sellers.map((s) => (
          <View key={s.id} style={styles.seller}>
            <View style={styles.avatar}>{s.avatarUrl ? <Image source={s.avatarUrl} style={StyleSheet.absoluteFill} contentFit="cover" /> : null}</View>
            <View style={{ flex: 1 }}>
              <Text style={styles.name}>
                {s.name}
                {s.role === "host" ? <Text style={{ color: C.accent, fontSize: 11 }}>  HOST</Text> : null}
              </Text>
              {s.blurb ? <Text style={styles.small}>{s.blurb}</Text> : null}
            </View>
          </View>
        ))}

        {products.length ? <Text style={styles.h2}>{e.phase === "upcoming" ? "Sneak peek" : "On sale"}</Text> : null}
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 10 }}>
          {products.map((p) => (
            <Pressable
              key={p.id}
              style={styles.product}
              onPress={() => void WebBrowser.openBrowserAsync(`${SITE_URL}${p.bookId ? `/books/${p.bookId}` : `/shop/product/${p.id}`}`)}
            >
              <View style={styles.productArt}>{p.thumbnailUrl ? <Image source={p.thumbnailUrl} style={StyleSheet.absoluteFill} contentFit="contain" /> : null}</View>
              {p.note ? <Text style={styles.note} numberOfLines={1}>{p.note.toUpperCase()}</Text> : null}
              <Text style={styles.productTitle} numberOfLines={2}>{p.title}</Text>
              {p.priceCents > 0 ? <Text style={styles.small}>${(p.priceCents / 100).toFixed(2)}</Text> : null}
            </Pressable>
          ))}
        </ScrollView>

        {e.runOfShow.length ? <Text style={styles.h2}>Run of show</Text> : null}
        {e.runOfShow.map((r, i) => (
          <View key={i} style={styles.ros}>
            <Text style={styles.rosTime}>{clock(e.startsAt, r.minute)}</Text>
            <View style={{ flex: 1 }}>
              <Text style={styles.name}>{r.title}</Text>
              {r.note ? <Text style={styles.small}>{r.note}</Text> : null}
            </View>
          </View>
        ))}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  hero: { height: 240, justifyContent: "flex-end", backgroundColor: C.surface },
  title: { color: C.text, fontSize: 26, fontWeight: "900", marginTop: 4 },
  tagline: { color: C.muted, fontSize: 15, marginTop: 4 },
  countdown: { color: C.cyan, fontSize: 18, fontWeight: "800", fontVariant: ["tabular-nums"] },
  desc: { color: C.muted, fontSize: 15, lineHeight: 21 },
  small: { color: C.faint, fontSize: 12 },
  h2: { color: C.text, fontSize: 18, fontWeight: "800", marginTop: 8 },
  seller: { flexDirection: "row", gap: 12, alignItems: "center", backgroundColor: C.surface, borderRadius: 10, padding: 10 },
  avatar: { width: 44, height: 44, borderRadius: 22, overflow: "hidden", backgroundColor: C.surface3 },
  name: { color: C.text, fontSize: 15, fontWeight: "700" },
  product: { width: 140 },
  productArt: { width: 140, height: 140, borderRadius: 8, overflow: "hidden", backgroundColor: C.surface2 },
  note: { color: C.accent, fontSize: 10, fontWeight: "800", marginTop: 6 },
  productTitle: { color: C.text, fontSize: 13, fontWeight: "600", marginTop: 4 },
  ros: { flexDirection: "row", gap: 12, backgroundColor: C.surface, borderRadius: 8, padding: 10 },
  rosTime: { color: C.cyan, fontSize: 14, fontWeight: "700", width: 72 },
});
