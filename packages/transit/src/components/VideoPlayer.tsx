import React, { useEffect } from "react";
import { StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import { useEvent, useEventListener } from "expo";
import { VideoView, useVideoPlayer } from "expo-video";

interface Props {
  url: string;
  title: string;
  image?: string | null;
  playing: boolean;
  contentFit?: "contain" | "cover";
  onProgress?: (position: number, duration: number) => void;
  onEnd?: () => void;
  style?: StyleProp<ViewStyle>;
}

/** One vertical episode, edge to edge, no controls: tap to pause is handled by the screen. */
export function VideoPlayer({ url, title, image, playing, contentFit = "cover", onProgress, onEnd, style }: Props) {
  const player = useVideoPlayer({ uri: url, metadata: { title, artwork: image ?? undefined } }, (p) => {
    p.timeUpdateEventInterval = 1;
    p.loop = false;
    p.staysActiveInBackground = false;
  });

  const { status } = useEvent(player, "statusChange", { status: player.status });
  useEffect(() => {
    if (status === "readyToPlay" && playing) player.play();
  }, [status, playing, player]);
  useEffect(() => {
    if (playing) player.play();
    else player.pause();
  }, [playing, player]);

  useEventListener(player, "timeUpdate", ({ currentTime }) => onProgress?.(currentTime, player.duration));
  useEventListener(player, "playToEnd", () => onEnd?.());

  return (
    <View style={[styles.box, style]}>
      <VideoView player={player} style={StyleSheet.absoluteFill} contentFit={contentFit} nativeControls={false} />
    </View>
  );
}

const styles = StyleSheet.create({ box: { backgroundColor: "#000", overflow: "hidden" } });
