import React from "react";
import { View } from "react-native";

// Web preview stand-in. The phone build uses cast.native.tsx (Chromecast).

export function CastButton(_props: { size?: number }) {
  return <View />;
}

/** Sends a stream to the connected Chromecast. False when none is connected. */
export function useCast(): (media: { url: string; title: string; image?: string | null; live?: boolean }) => Promise<boolean> {
  return async () => false;
}

export function useIsCasting(): boolean {
  return false;
}
