import { useEffect, useState } from 'react';
import { ActivityIndicator, NativeModules, Text, View } from 'react-native';
import { WebView } from 'react-native-webview';
import type { CampusApi } from './api';
import { openLink } from './DetailScreen';
import { AppError } from './network';
import { allowPortalNavigation, isPortalDocument, portalBootstrap, secondPortalBootstrapUrl, secondPortalOrigin, secondPortalWarmup } from './secondPortal';
import { Button, colors, IconButton, StatusBox, styles } from './ui';

/** Open the official site in an ephemeral, owner-verified WebView.
 * @param props API client, close callback, and expired-binding authorization callback.
 * @returns In-app official browser; aborts bootstrap on close and does not persist its credential.
 */
export function SecondClassPortal({ api, back, authorize }: { api: CampusApi; back: () => void; authorize: () => void }) {
  const [source, setSource] = useState<{ html: string; baseUrl: string }>();
  const [phase, setPhase] = useState<'session' | 'page' | 'ready' | 'session-error' | 'page-error'>('session');
  const [slow, setSlow] = useState(false);
  const [needsAuthorization, setNeedsAuthorization] = useState(false);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setPhase('session'); setSource(undefined); setNeedsAuthorization(false);
    void api.secondWebSession(controller.signal).then(session => {
      if (!controller.signal.aborted) {
        const html = portalBootstrap(session);
        setSource({ html, baseUrl: secondPortalBootstrapUrl });
        setPhase('page');
      }
    }).catch(error => {
      if (controller.signal.aborted) return;
      setNeedsAuthorization(error instanceof AppError && ['binding', 'expired', 'authentication'].includes(error.kind));
      setPhase('session-error');
    });
    return () => controller.abort();
  }, [api, revision]);
  useEffect(() => () => { void NativeModules.AustPortalPrivacy?.clear().catch(() => {}); }, []);
  useEffect(() => {
    setSlow(false);
    const timeout = setTimeout(() => setSlow(true), 6_000);
    return () => clearTimeout(timeout);
  }, [revision]);
  const failed = phase === 'session-error' || phase === 'page-error';
  const retry = () => {
    setSource(undefined);
    setPhase('session');
    setRevision(value => value + 1);
  };
  const openBrowser = () => { void openLink(secondPortalOrigin + '/#/home'); };
  return <View style={styles.root} testID="second-portal-screen">
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12 }}>
      <IconButton label="关闭第二课堂网页" name="close" onPress={back} />
      <View style={{ flex: 1 }}>
        <Text style={styles.sectionTitle}>第二课堂</Text>
        <Text style={styles.meta}>官方网页 · 当前二课账号</Text>
      </View>
      <IconButton label="系统浏览器打开" name="open-outline" onPress={openBrowser} />
      <IconButton label="重新载入第二课堂网页" name="reload-outline" onPress={retry} />
    </View>
    {failed ? <View style={styles.content}>
      <StatusBox title={phase === 'session-error' ? '暂时无法衔接二课登录' : '官方网页加载失败'}
        action={needsAuthorization ? { title: '检查二课授权', run: authorize } : { title: '重新加载', run: retry }}>
        可在系统浏览器中打开第二课堂官网。
      </StatusBox>
      <Button title="在系统浏览器打开二课官网" icon="open-outline" onPress={openBrowser} />
    </View>
      : <View style={{ flex: 1 }}>
        {phase !== 'ready' && <View style={{ padding: 12, gap: 8, backgroundColor: colors.paper }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <ActivityIndicator color={colors.forest} />
            <Text style={[styles.subtitle, { flex: 1 }]}>{slow ? '应用内打开较慢，也可以直接用浏览器访问。'
              : phase === 'session' ? '正在衔接二课登录' : '正在载入青春安理第二课堂网页…'}</Text>
          </View>
          <Button title="用系统浏览器打开" icon="open-outline" quiet onPress={openBrowser} />
        </View>}
        <WebView key={revision} testID="second-portal-webview" source={source ?? secondPortalWarmup} style={{ flex: 1 }}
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
      </View>}
  </View>;
}
