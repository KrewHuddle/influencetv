import {WebView} from '@amazon-devices/webview';
import * as React from 'react';
import {useCallback, useRef, useState} from 'react';
import {BackHandler, Pressable, StyleSheet, Text, View} from 'react-native';
import {
  useHideSplashScreenCallback,
  usePreventHideSplashScreen,
} from '@amazon-devices/react-native-kepler';
import {
  WebViewErrorEvent,
  WebViewHttpErrorEvent,
  WebViewNavigationEvent,
} from '@amazon-devices/webview/dist/types/WebViewTypes';

/**
 * Influence TV for Vega OS: the website's TV app (influencetvnetwork.com/tv),
 * built for the remote, in Amazon's web view. Remote keys go to the page;
 * the page says when Back should leave the app ({type: "exit"}).
 *
 * Because the app is the website, every change to the /tv pages reaches
 * Vega devices without a new store release.
 */
const TV_URL = 'https://influencetvnetwork.com/tv';

const MAGENTA = '#EF00D8';

export const App = () => {
  const webRef = useRef(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  usePreventHideSplashScreen();
  const hideSplashScreen = useHideSplashScreenCallback();

  const onMessage = useCallback((event: {nativeEvent: {data: string}}) => {
    try {
      const msg = JSON.parse(event.nativeEvent.data) as {type?: string};
      if (msg.type === 'exit') {
        BackHandler.exitApp();
      }
    } catch {
      // not ours
    }
  }, []);

  if (failed) {
    return (
      <View style={styles.error}>
        <Text style={styles.errorTitle}>Can't reach Influence TV</Text>
        <Text style={styles.errorBody}>
          Check that your Fire TV is connected to the internet, then try again.
        </Text>
        <Pressable
          hasTVPreferredFocus
          style={({focused}) => [styles.button, focused && styles.buttonFocused]}
          onPress={() => {
            setFailed(false);
            setAttempt((n) => n + 1);
          }}>
          <Text style={styles.buttonText}>Try again</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <WebView
        key={attempt}
        ref={webRef}
        style={styles.webview}
        allowSystemKeyEvents
        allowsDefaultMediaControl
        domStorageEnabled
        hasTVPreferredFocus
        javaScriptEnabled
        mediaPlaybackRequiresUserAction={false}
        mixedContentMode="compatibility"
        source={{uri: TV_URL}}
        onMessage={onMessage}
        onLoad={(_event: WebViewNavigationEvent) => {
          hideSplashScreen();
        }}
        onError={({nativeEvent: {code, url, description}}: WebViewErrorEvent) => {
          console.error(`[onError]: (${code}: ${url}) ${description}`);
          hideSplashScreen();
          setFailed(true);
        }}
        onHttpError={({
          nativeEvent: {url, statusCode, isMainFrame},
        }: WebViewHttpErrorEvent) => {
          console.error(`[onHttpError]: (${statusCode}: ${url})`);
          if (isMainFrame && statusCode >= 500) {
            hideSplashScreen();
            setFailed(true);
          }
        }}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  container: {flex: 1, backgroundColor: '#0B0B0B'},
  webview: {backgroundColor: '#0B0B0B'},
  error: {
    flex: 1,
    backgroundColor: '#0B0B0B',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 80,
  },
  errorTitle: {color: '#FFFFFF', fontSize: 44, fontWeight: '800'},
  errorBody: {color: 'rgba(255,255,255,0.7)', fontSize: 26, marginTop: 16, textAlign: 'center'},
  button: {
    marginTop: 40,
    paddingHorizontal: 40,
    paddingVertical: 16,
    borderRadius: 4,
    borderWidth: 2,
    borderColor: MAGENTA,
  },
  buttonFocused: {backgroundColor: MAGENTA},
  buttonText: {color: '#FFFFFF', fontSize: 26, fontWeight: '700'},
});
