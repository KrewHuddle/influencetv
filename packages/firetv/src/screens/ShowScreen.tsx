import React, { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Image,
  StyleSheet,
  Text,
  View,
} from "react-native";
import type { StackScreenProps } from "@react-navigation/stack";
import LinearGradient from "react-native-linear-gradient";
import type { RootStackParamList } from "../navigation/RootNavigator";
import { Button } from "../components/Button";
import { MediaCard } from "../components/MediaCard";
import { api } from "../lib/api";
import { COLORS, SAFE } from "../lib/constants";
import {
  episodeLabel,
  formatDuration,
  type Episode,
  type ShowDetail,
} from "../lib/types";

type Props = StackScreenProps<RootStackParamList, "Show">;

interface Group {
  key: string;
  label: string;
  seasonNumber: number | null;
  episodes: Episode[];
}

const COLUMNS = 4;

// Every episode plays: uploaded files natively, YouTube ones in YouTube's player.
const playable = (_e: Episode) => true;

export function ShowScreen({ route, navigation }: Props) {
  const { slug } = route.params;
  const [show, setShow] = useState<ShowDetail | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [groupKey, setGroupKey] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    api
      .get<ShowDetail>(`/api/shows/${encodeURIComponent(slug)}`)
      .then((d) => {
        if (!cancelled) setShow(d);
      })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, [slug]);

  const groups = useMemo<Group[]>(() => {
    if (!show) return [];
    const list: Group[] = show.seasons.map((s) => ({
      key: s.id,
      label: s.title ? `Season ${s.number}: ${s.title}` : `Season ${s.number}`,
      seasonNumber: s.number,
      episodes: s.episodes.filter(playable),
    }));
    const loose = show.episodes.filter(playable);
    if (loose.length) {
      list.push({
        key: "loose",
        label: list.length ? "More Episodes" : "Episodes",
        seasonNumber: null,
        episodes: loose,
      });
    }
    return list.filter((g) => g.episodes.length);
  }, [show]);

  const group = groups.find((g) => g.key === groupKey) ?? groups[0];

  // Plays an episode, then the rest of its season in order.
  const play = (g: Group, index: number) => {
    const ids = g.episodes.map((e) => e.id);
    navigation.navigate("VODPlayer", {
      videoId: ids[index],
      queue: ids.slice(index + 1),
    });
  };

  if (!loaded) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={COLORS.accent} size="large" />
      </View>
    );
  }

  if (!show || !group) {
    return (
      <View style={styles.center}>
        <Text style={styles.title}>{show ? show.title : "Show not found"}</Text>
        <Text style={styles.hint}>
          {show
            ? "No episodes to watch on TV yet."
            : "We couldn’t load this show."}{" "}
          Press Back to return.
        </Text>
      </View>
    );
  }

  const art =
    show.banner_url ?? show.poster_url ?? group.episodes[0]?.thumbnail_url;

  return (
    <View style={styles.container}>
      <FlatList
        data={group.episodes}
        key={group.key}
        keyExtractor={(e) => e.id}
        numColumns={COLUMNS}
        columnWrapperStyle={styles.gridRow}
        contentContainerStyle={styles.grid}
        ListHeaderComponent={
          <View>
            <View style={styles.hero}>
              {art ? (
                <Image
                  source={{ uri: art }}
                  style={StyleSheet.absoluteFill}
                  resizeMode="cover"
                />
              ) : null}
              <LinearGradient
                colors={[
                  "rgba(10,11,13,0.95)",
                  "rgba(10,11,13,0.6)",
                  "rgba(10,11,13,0.15)",
                ]}
                start={{ x: 0, y: 0.5 }}
                end={{ x: 1, y: 0.5 }}
                style={StyleSheet.absoluteFill}
              />
              <View style={styles.heroText}>
                <Text style={styles.kicker}>
                  {(show.channel_name ?? "Influence TV").toUpperCase()}
                </Text>
                <Text style={styles.heroTitle} numberOfLines={1}>
                  {show.title}
                </Text>
                {show.description ? (
                  <Text style={styles.heroBody} numberOfLines={3}>
                    {show.description}
                  </Text>
                ) : null}
                <View style={styles.heroActions}>
                  <Button
                    primary
                    hasTVPreferredFocus
                    label={
                      group.seasonNumber
                        ? `Play Season ${group.seasonNumber}`
                        : "Play"
                    }
                    onSelect={() => play(group, 0)}
                  />
                </View>
              </View>
            </View>
            {groups.length > 1 && (
              <View style={styles.tabs}>
                {groups.map((g) => (
                  <Button
                    key={g.key}
                    label={g.label}
                    primary={g.key === group.key}
                    onSelect={() => setGroupKey(g.key)}
                  />
                ))}
              </View>
            )}
          </View>
        }
        renderItem={({ item, index }) => {
          const label = episodeLabel(
            group.seasonNumber,
            item.episode_number ?? index + 1,
          );
          return (
            <MediaCard
              title={item.title}
              subtitle={label}
              imageUrl={item.thumbnail_url ?? art}
              badge={item.is_premium ? "premium" : null}
              corner={formatDuration(item.duration_seconds)}
              width={424}
              height={238}
              onSelect={() => play(group, index)}
            />
          );
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.black },
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: COLORS.black,
    gap: 12,
    paddingHorizontal: SAFE.x,
  },
  title: { color: COLORS.white, fontSize: 36, fontWeight: "800" },
  hint: { color: COLORS.textMuted, fontSize: 22, textAlign: "center" },
  grid: {
    paddingHorizontal: SAFE.x,
    paddingTop: SAFE.y,
    paddingBottom: SAFE.y,
    gap: 24,
  },
  gridRow: { gap: 24 },
  hero: {
    height: 360,
    borderRadius: 4,
    overflow: "hidden",
    backgroundColor: COLORS.surface1,
    justifyContent: "center",
  },
  heroText: { paddingHorizontal: 40, maxWidth: 1000 },
  kicker: {
    color: COLORS.accent,
    fontSize: 16,
    fontWeight: "800",
    letterSpacing: 2,
    marginBottom: 8,
  },
  heroTitle: { color: COLORS.white, fontSize: 52, fontWeight: "800" },
  heroBody: {
    color: COLORS.textSecondary,
    fontSize: 22,
    marginTop: 8,
    lineHeight: 30,
  },
  heroActions: { flexDirection: "row", marginTop: 24 },
  tabs: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 12,
    marginTop: 24,
    marginBottom: 4,
  },
});
