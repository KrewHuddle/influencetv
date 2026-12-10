import React, { useCallback } from "react";
import GoogleCast, {
  CastButton as GCastButton,
  CastState,
  MediaStreamType,
  useCastState,
  useRemoteMediaClient,
} from "react-native-google-cast";
import { C } from "./theme";

// Chromecast, through Google's default receiver. YouTube titles can't be cast
// this way (YouTube has its own cast button in its player).

export function CastButton({ size = 24 }: { size?: number }) {
  return <GCastButton style={{ width: size, height: size, tintColor: C.text }} />;
}

export function useIsCasting(): boolean {
  return useCastState() === CastState.CONNECTED;
}

export function useCast() {
  const client = useRemoteMediaClient();
  return useCallback(
    async (media: { url: string; title: string; image?: string | null; live?: boolean }) => {
      if (!client) return false;
      await client.loadMedia({
        autoplay: true,
        mediaInfo: {
          contentUrl: media.url,
          contentType: "application/x-mpegURL",
          streamType: media.live ? MediaStreamType.LIVE : MediaStreamType.BUFFERED,
          metadata: {
            type: "generic",
            title: media.title,
            images: media.image ? [{ url: media.image }] : [],
          },
        },
      });
      GoogleCast.showExpandedControls();
      return true;
    },
    [client]
  );
}
