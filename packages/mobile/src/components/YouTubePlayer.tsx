import React, { useCallback, useMemo, useRef } from "react";
import { StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import { WebView } from "react-native-webview";
import { useFocusEffect } from "expo-router";
import { SITE_URL } from "@/lib/config";

interface Props {
  videoId: string;
  /** Seconds to start from. */
  startAt?: number;
  autoPlay?: boolean;
  /** Live programme: no seek bar, so viewers stay in step with the channel. */
  live?: boolean;
  onProgress?: (position: number, duration: number) => void;
  onEnd?: () => void;
  style?: StyleProp<ViewStyle>;
}

/**
 * YouTube's own embedded player. Much of the catalogue is hosted on YouTube,
 * and the embed is how YouTube allows other apps to show its videos.
 */
export function YouTubePlayer({ videoId, startAt = 0, autoPlay = true, live, onProgress, onEnd, style }: Props) {
  const html = useMemo(() => {
    const vars = JSON.stringify({
      autoplay: autoPlay ? 1 : 0,
      playsinline: 1,
      rel: 0,
      modestbranding: 1,
      controls: live ? 0 : 1,
      disablekb: live ? 1 : 0,
      start: Math.max(0, Math.floor(startAt)),
      origin: SITE_URL,
    });
    return `<!DOCTYPE html><html><head>
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1">
<style>html,body{margin:0;height:100%;background:#000;overflow:hidden}#p{position:absolute;inset:0;width:100%;height:100%}</style>
</head><body><div id="p"></div>
<script src="https://www.youtube.com/iframe_api"></script>
<script>
var send=function(m){window.ReactNativeWebView&&window.ReactNativeWebView.postMessage(JSON.stringify(m))};
var player;
function onYouTubeIframeAPIReady(){
  player=new YT.Player('p',{videoId:${JSON.stringify(videoId)},playerVars:${vars},
    events:{
      onReady:function(e){${autoPlay ? "e.target.playVideo();" : ""}},
      onStateChange:function(e){if(e.data===0)send({type:'end'})},
      onError:function(e){send({type:'error',code:e.data})}
    }});
  setInterval(function(){
    if(player&&player.getCurrentTime&&player.getPlayerState&&player.getPlayerState()===1){
      send({type:'time',t:player.getCurrentTime(),d:player.getDuration()})
    }
  },2000);
}
</script></body></html>`;
  }, [videoId, startAt, autoPlay, live]);

  // Pause when another screen opens on top; resume when the viewer returns.
  const web = useRef<{ injectJavaScript: (js: string) => void } | null>(null);
  useFocusEffect(
    useCallback(() => {
      web.current?.injectJavaScript("try{player&&player.playVideo&&player.playVideo()}catch(e){};true;");
      return () => web.current?.injectJavaScript("try{player&&player.pauseVideo&&player.pauseVideo()}catch(e){};true;");
    }, []),
  );

  return (
    <View style={[styles.box, style]}>
      <WebView
        ref={web as never}
        source={{ html, baseUrl: SITE_URL }}
        style={styles.web}
        allowsInlineMediaPlayback
        allowsFullscreenVideo
        mediaPlaybackRequiresUserAction={false}
        allowsAirPlayForMediaPlayback
        javaScriptEnabled
        scrollEnabled={false}
        bounces={false}
        setSupportMultipleWindows={false}
        // Keep the page itself put (taps on YouTube's logo would open
        // youtube.com in the player); the embedded player loads freely.
        onShouldStartLoadWithRequest={(r) =>
          r.isTopFrame === false || r.url.startsWith(SITE_URL) || r.url.startsWith("about:")
        }
        onMessage={(e) => {
          try {
            const m = JSON.parse(e.nativeEvent.data) as { type: string; t?: number; d?: number };
            if (m.type === "time") onProgress?.(m.t ?? 0, m.d ?? 0);
            else if (m.type === "end") onEnd?.();
          } catch {
            /* not ours */
          }
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  box: { backgroundColor: "#000", overflow: "hidden" },
  web: { flex: 1, backgroundColor: "#000" },
});
