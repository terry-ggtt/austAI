import { useEffect, useState } from 'react';
import { ActivityIndicator, NativeModules, StyleSheet, Text, View } from 'react-native';
import { WebView } from 'react-native-webview';
import type { CampusApi } from './api';
import { openLink } from './DetailScreen';
import { allowPortalNavigation, isPortalDocument, portalBootstrap, secondPortalBootstrapUrl, secondPortalOrigin, secondPortalWarmup } from './secondPortal';
import { Button, colors, IconButton, StatusBox, styles } from './ui';

/** Open the official site in an ephemeral, owner-verified WebView.
 * @param props API client, close callback, and expired-binding authorization callback.
 * @returns In-app official browser; aborts bootstrap on close and does not persist its credential.
 */
export function SecondClassPortal({ api, back, authorize }: { api: CampusApi; back: () => void; authorize: () => void }) {
  const [source, setSource] = useState<{ html: string; baseUrl: string }>();
  const [phase, setPhase] = useState<'session' | 'page' | 'ready' | 'session-error' | 'page-error'>('session');
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setPhase('session'); setSource(undefined);
    void api.secondWebSession(controller.signal).then(session => {
      if (!controller.signal.aborted) {
        const html = portalBootstrap(session);
        setSource({ html, baseUrl: secondPortalBootstrapUrl });
        setPhase('page');
      }
    }).catch(() => { if (!controller.signal.aborted) setPhase('session-error'); });
    return () => controller.abort();
  }, [api, revision]);
  useEffect(() => () => { void NativeModules.AustPortalPrivacy?.clear().catch(() => {}); }, []);
  useEffect(() => {
    if (phase !== 'page') return;
    const timeout = setTimeout(() => setPhase('page-error'), 20_000);
    return () => clearTimeout(timeout);
  }, [phase, revision]);
  const failed = phase === 'session-error' || phase === 'page-error';
  const retry = () => {
    setSource(undefined);
    setPhase('session');
    setRevision(value => value + 1);
  };
  return <View style={styles.root} testID="second-portal-screen">
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12 }}>
      <IconButton label="关闭第二课堂网页" name="close" onPress={back} />
      <View style={{ flex: 1 }}>
        <Text style={styles.sectionTitle}>第二课堂</Text>
        <Text style={styles.meta}>官方网页 · 当前二课账号</Text>
      </View>
      <IconButton label="系统浏览器打开" name="open-outline" onPress={() => { void openLink(secondPortalOrigin + '/', false); }} />
      <IconButton label="重新载入第二课堂网页" name="reload-outline" onPress={retry} />
    </View>
    {failed ? <View style={styles.content}>
      <StatusBox title={phase === 'session-error' ? '暂时无法衔接二课登录' : '官方网页加载超时或失败'}
        action={phase === 'session-error' ? { title: '检查二课授权', run: authorize } : { title: '重新加载', run: retry }}>
        可在系统浏览器中打开第二课堂官网。
      </StatusBox>
      <Button title="在系统浏览器打开二课官网" icon="open-outline" quiet onPress={() => { void openLink(secondPortalOrigin + '/', false); }} />
    </View>
      : <View style={{ flex: 1 }}><WebView key={revision} testID="second-portal-webview" source={source ?? secondPortalWarmup} style={{ flex: 1 }}
        incognito cacheEnabled={false} domStorageEnabled javaScriptEnabled mixedContentMode="never"
        originWhitelist={[secondPortalOrigin + '*', 'about:blank']} setSupportMultipleWindows={false}
        allowFileAccess={false} allowFileAccessFromFileURLs={false} allowUniversalAccessFromFileURLs={false}
        onShouldStartLoadWithRequest={request => allowPortalNavigation(request.url)}
        onLoad={event => {
          if (source && isPortalDocument(event.nativeEvent.url)) {
            setPhase(previous => previous === 'page' ? 'ready' : previous);
          }
        }}
        onError={() => { if (source) setPhase('page-error'); }}
        onHttpError={event => {
          const url = event.nativeEvent.url;
          const isMainDoc = url === secondPortalOrigin || url === secondPortalOrigin + '/' || url.startsWith(secondPortalOrigin + '/#/');
          if (source && isMainDoc && event.nativeEvent.statusCode >= 400) setPhase('page-error');
        }}
      />
        {phase !== 'ready' && <View style={[StyleSheet.absoluteFill, { padding: 20, alignItems: 'center', gap: 10, backgroundColor: colors.paper }]}>
          <ActivityIndicator color={colors.forest} />
          <Text style={styles.subtitle}>{phase === 'session' ? '正在衔接二课登录' : '正在载入青春安理第二课堂网页…'}</Text>
        </View>}
      </View>}
  </View>;
}
