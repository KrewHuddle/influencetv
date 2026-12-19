import React, { useEffect, useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { Stack, router, useLocalSearchParams } from "expo-router";
import { LinearPlayer } from "@/components/LinearPlayer";
import { LiveShopping } from "@/components/LiveShopping";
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
      <LinearPlayer channel={channel} onNowPlaying={setNow} />
      <LiveShopping channelId={channel.id} slug={channel.slug} />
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
