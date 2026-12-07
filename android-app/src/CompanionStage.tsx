import { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { WebView } from 'react-native-webview';
import { AiCharacter } from './AiCharacter';
import { useMotionDisabled } from './motion';
import type { Persona, PersonaId } from './personas';
import viewer from './companionViewer.json';

export const companionActions: Record<PersonaId, string> = {
  moe: '歪头撒娇', cartoon: '雀跃摇尾', luxury: '光环回旋', robot: '机甲敬礼',
  senior_boy: '点头致意', senior_girl: '举起笔记板',
};

/** Display a depth-warped original illustration, falling back to the selected portrait if graphics fail.
 * @param props Selected persona, viewport size, and optional tap callback for the chat tip.
 * @returns A parallax portrait with an accessible tap action. Key by persona on the caller.
 */
export function CompanionStage({ persona, size, onTap }: { persona: Persona; size: number; onTap?: () => void }) {
  const web = useRef<WebView>(null);
  const muted = useMotionDisabled();
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const action = companionActions[persona.id];
  const texture = viewer.textures[persona.id];
  const kind = Object.keys(viewer.textures).indexOf(persona.id);
  const source = useMemo(() => ({ html: `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; script-src 'unsafe-inline'; style-src 'unsafe-inline'"><style>*{margin:0}canvas{display:block;width:100vw;height:100vh;touch-action:none}</style><img hidden src="data:image/png;base64,${texture}"><canvas></canvas><script>window.companionOptions={kind:${kind},vertex:${JSON.stringify(viewer.vertex)}};${viewer.script.replace(/<\/script/gi,'<\\/script')}</script>` }), [texture, kind]);
  useEffect(() => {
    if (ready && !failed) web.current?.injectJavaScript(`window.companionStage?.setMotion(${!muted});true;`);
  }, [muted, ready, failed]);
  useEffect(() => {
    if (!action || ready || failed) return;
    const timeout = setTimeout(() => setFailed(true), 10000);
    return () => clearTimeout(timeout);
  }, [action, ready, failed]);

  if (!action || failed) return <Pressable disabled={!onTap} onPress={onTap} accessibilityRole="button"
    accessibilityLabel={persona.name + '，轻触切换提示'}><AiCharacter size={size} personaOverride={persona} /></Pressable>;
  return <View style={{ width: size, height: size }} accessible accessibilityRole="button"
    accessibilityLabel={persona.name + '，' + action} accessibilityHint="轻点互动，拖动体验视差"
    onAccessibilityTap={() => { web.current?.injectJavaScript('window.companionStage?.react();true;'); onTap?.(); }}>
    <WebView ref={web} source={source} originWhitelist={['*']} scrollEnabled={false}
      style={styles.web} overScrollMode="never" importantForAccessibility="no-hide-descendants"
      allowFileAccess={false} javaScriptCanOpenWindowsAutomatically={false}
      onShouldStartLoadWithRequest={request => request.url === 'about:blank' || request.url.startsWith('data:text/html')}
      onError={() => setFailed(true)} onRenderProcessGone={() => setFailed(true)}
      onMessage={({ nativeEvent }) => {
        if (nativeEvent.data === 'ready') setReady(true);
        if (nativeEvent.data === 'failed') setFailed(true);
        if (nativeEvent.data === 'tap') onTap?.();
      }} />
    {!ready && <View pointerEvents="none" style={StyleSheet.absoluteFill}><AiCharacter size={size} personaOverride={persona} /></View>}
  </View>;
}
const styles = StyleSheet.create({ web: { backgroundColor: 'transparent' } });

