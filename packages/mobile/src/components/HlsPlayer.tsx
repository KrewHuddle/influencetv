import React, { useCallback, useEffect, useRef } from "react";
import { Platform, StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import { useEvent, useEventListener } from "expo";
import { useFocusEffect } from "expo-router";
import { VideoAirPlayButton, VideoView, useVideoPlayer } from "expo-video";
import { useWatchBeat, type WatchTarget } from "@/lib/watchBeat";
import { CastButton, useCast, useIsCasting } from "@/lib/cast";
import { C } from "@/lib/theme";

interface Props {
  url: string;
  title: string;
  image?: string | null;
  /** Live stream: no seeking, joins at the live edge. */
  live?: boolean;
  /** Seconds to start from (resume, or joining a programme midway). */
  startAt?: number;
  autoPlay?: boolean;
  muted?: boolean;
  loop?: boolean;
  contentFit?: "contain" | "cover";
  nativeControls?: boolean;
  /** Cast and AirPlay buttons over the video. */
  showCast?: boolean;
  onProgress?: (position: number, duration: number) => void;
  onEnd?: () => void;
  style?: StyleProp<ViewStyle>;
  /** What this is, for watch-time numbers. */
  watch?: WatchTarget | null;
}

/** HLS playback (expo-video) with AirPlay, Chromecast and picture in picture. */
export function HlsPlayer({
  url,
  title,
  image,
  live,
  startAt = 0,
  autoPlay = true,
  muted = false,
  loop = false,
  contentFit = "contain",
  nativeControls = true,
  showCast = true,
  onProgress,
  onEnd,
  style,
  watch,
}: Props) {
  const player = useVideoPlayer({ uri: url, metadata: { title, artwork: image ?? undefined } }, (p) => {
    p.timeUpdateEventInterval = 1;
    p.loop = loop;
    p.muted = muted;
    p.staysActiveInBackground = false;
    // Android: no lock-screen player until background playback returns (needs a Play demo video).
    p.showNowPlayingNotification = Platform.OS === "ios";
  });

  // Seek once, when the video is ready.
  const seeked = useRef(false);
  useWatchBeat(watch, () => {
    try {
      return { playing: player.playing, position: player.currentTime, duration: player.duration };
    } catch {
      return { playing: false };
    }
  });
  const { status } = useEvent(player, "statusChange", { status: player.status });
  useEffect(() => {
    if (status !== "readyToPlay" || seeked.current) return;
    seeked.current = true;
    if (!live && startAt > 5) player.currentTime = startAt;
    if (autoPlay) player.play();
  }, [status, live, startAt, autoPlay, player]);

  useEffect(() => {
    player.muted = muted;
  }, [muted, player]);

  useEffect(() => {
    if (autoPlay) player.play();
    else player.pause();
  }, [autoPlay, player]);

  // Stop when another screen opens on top (a show picked from the live
  // channel), and pick back up when the viewer comes back.
  const playOnReturn = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (playOnReturn.current) {
        playOnReturn.current = false;
        try {
          player.play();
        } catch {
          /* player gone */
        }
      }
      return () => {
        try {
          playOnReturn.current = player.playing;
          player.pause();
        } catch {
          /* player already released */
        }
      };
    }, [player]),
  );

  useEventListener(player, "timeUpdate", ({ currentTime }) => {
    onProgress?.(currentTime, player.duration);
  });
  useEventListener(player, "playToEnd", () => onEnd?.());

  // Chromecast: when a cast session starts, hand the stream over.
  const casting = useIsCasting();
  const cast = useCast();
  useEffect(() => {
    if (!casting) return;
    player.pause();
    void cast({ url, title, image, live });
  }, [casting, cast, url, title, image, live, player]);

  return (
    <View style={[styles.box, style]}>
      <VideoView
        player={player}
        style={StyleSheet.absoluteFill}
        contentFit={contentFit}
        nativeControls={nativeControls}
        allowsPictureInPicture
        fullscreenOptions={{ enable: true }}
      />
      {showCast && (
        <View style={styles.cast} pointerEvents="box-none">
          {Platform.OS === "ios" && (
            <VideoAirPlayButton style={styles.icon} tint={C.text} activeTint={C.accent} />
          )}
          <CastButton size={24} />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { backgroundColor: "#000", overflow: "hidden" },
  cast: { position: "absolute", top: 8, right: 8, flexDirection: "row", gap: 12, alignItems: "center" },
  icon: { width: 26, height: 26 },
});
