import React from "react";
import { View, type StyleProp, type ViewStyle } from "react-native";

// Web preview: a plain YouTube embed (no progress events).
export function YouTubePlayer({
  videoId,
  startAt = 0,
  autoPlay = true,
  style,
}: {
  videoId: string;
  startAt?: number;
  autoPlay?: boolean;
  live?: boolean;
  onProgress?: (position: number, duration: number) => void;
  onEnd?: () => void;
  style?: StyleProp<ViewStyle>;
}) {
  const src = `https://www.youtube.com/embed/${videoId}?autoplay=${autoPlay ? 1 : 0}&mute=1&playsinline=1&rel=0&start=${Math.floor(startAt)}`;
  return (
    <View style={[{ backgroundColor: "#000", overflow: "hidden" }, style]}>
      {React.createElement("iframe", {
        src,
        style: { border: 0, width: "100%", height: "100%" },
        allow: "autoplay; encrypted-media; picture-in-picture",
        allowFullScreen: true,
      })}
    </View>
  );
}
