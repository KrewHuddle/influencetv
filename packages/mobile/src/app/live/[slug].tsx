import React, { useCallback, useEffect, useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { Stack, router, useLocalSearchParams } from "expo-router";
import { LinearPlayer } from "@/components/LinearPlayer";
import { LiveShopping } from "@/components/LiveShopping";
import { MomentCard } from "@/components/MomentCard";
import { ProductSheet } from "@/components/ProductSheet";
import { momentKey, useCardView, type Moment } from "@/lib/productCards";
import { Button, Kicker, Loading, Message } from "@/components/ui";
import { api } from "@/lib/api";
import { openTransitTV } from "@/lib/transit";
import { C, PAD } from "@/lib/theme";
import type { Channel, NowPlaying } from "@/lib/types";

/** Watch a channel as it airs. */
export default function LiveChannel() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  const [channel, setChannel] = useState<Channel | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [now, setNow] = useState<NowPlaying | null>(null);
  const [card, setCard] = useState<{ card: Moment; videoId: string | null } | null>(null);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const onCard = useCallback((c: Moment | null, videoId: string | null) => setCard(c ? { card: c, videoId } : null), []);
  const [sheet, setSheet] = useState<Moment | null>(null);
  const shown = card && momentKey(card.card) !== dismissed ? card.card : null;
  useCardView(shown, { videoId: card?.videoId ?? null, channelId: channel?.id ?? null, context: "linear" });

  useEffect(() => {
    let cancelled = false;
    api
      .get<{ channel: Channel }>(`/api/channels/slug/${encodeURIComponent(slug)}`)
      .then((d) => {
        if (cancelled) return;
        // Transit TV's short shows live in the Transit TV app.
        if (d.channel?.is_feed) {
          openTransitTV();
          router.back();
        }
        else setChannel(d.channel);
      })
      .catch(() => undefined)
      .finally(() => !cancelled && setLoaded(true));
    return () => {
      cancelled = true;
    };
  }, [slug]);

  if (!loaded) return <Loading />;
  if (!channel) return <Message title="Channel not found" body="It may have moved or gone off the air." />;

  return (
    <ScrollView style={{ backgroundColor: C.bg }}>
      <Stack.Screen options={{ title: channel.name }} />
      <View>
        <LinearPlayer channel={channel} onNowPlaying={setNow} />
        {shown ? <MomentCard card={shown} onOpen={setSheet} onClose={() => setDismissed(momentKey(shown))} /> : null}
      </View>
      <LiveShopping channelId={channel.id} slug={channel.slug} onCard={onCard} />
      <ProductSheet productId={sheet?.productId ?? null} channelId={channel.id} videoId={card?.videoId ?? null} sponsored={sheet?.sponsored} onClose={() => setSheet(null)} />
      <View style={styles.body}>
        <Kicker color={C.live}>● ON AIR</Kicker>
        <Text style={styles.title}>{now?.title ?? channel.current_show ?? channel.name}</Text>
        {now?.nextTitle ? <Text style={styles.next}>Up next: {now.nextTitle}</Text> : null}
        {channel.description ? <Text style={styles.desc}>{channel.description}</Text> : null}
        <Button kind="secondary" label="Browse this channel’s videos" onPress={() => router.push(`/channel/${channel.slug}`)} style={{ marginTop: 16 }} />
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  body: { padding: PAD },
  title: { color: C.text, fontSize: 22, fontWeight: "800", marginTop: 4 },
  next: { color: C.muted, fontSize: 14, marginTop: 6 },
  desc: { color: C.muted, fontSize: 15, lineHeight: 21, marginTop: 12 },
});
