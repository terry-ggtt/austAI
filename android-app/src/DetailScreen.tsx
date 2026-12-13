import { WebView } from 'react-native-webview';
import { useCallback } from 'react';
import { Alert, Linking, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { CampusApi } from './api';
import { MotionPressable } from './motion';
import { externalUrl } from './network';
import { Button, colors, Icon, IconButton, StatusBox, styles } from './ui';
import { useRemote } from './useRemote';

/** Send a validated external document to Android's associated app or browser. */
export async function openLink(url: string, official = false) {
  const destination = externalUrl(url, official);
  if (!destination) {
    Alert.alert('无法打开链接', '来源提供的链接格式有误。');
    return;
  }
  try {
    await Linking.openURL(destination);
  } catch {
    Alert.alert('无法打开链接', '请确认手机已安装浏览器或可处理此链接的应用。');
  }
}

/** Show the authoritative announcement text, attachments and official link on an editorial reading page. */
export function DetailScreen({ api, id, back }: { api: CampusApi; id: number; back: () => void }) {
  const load = useCallback((signal: AbortSignal) => api.detail(id, signal), [api, id]);
  const { state, retry } = useRemote(true, load);
  const result = state.type === 'ready' ? state.data : null;
  const original = result && !result.content?.trim() && !result.attachments.length
    ? externalUrl(result.sourceUrl, true) : null;
  return <View style={styles.root} testID="detail-screen">
    <View style={s.top}>
      <IconButton name="arrow-back" label="返回" testID="detail-back" onPress={back} />
      <Text style={s.topTitle} accessibilityRole="header">公告正文</Text>
    </View>
    {original?.startsWith('https://') ? <>
      <WebView key={original} source={{ uri: original }} javaScriptEnabled={false} allowFileAccess={false}
        thirdPartyCookiesEnabled={false} mixedContentMode="never" originWhitelist={['*']}
        onShouldStartLoadWithRequest={({ url }) => url.startsWith('https://') && !!externalUrl(url, true)}
        startInLoadingState renderLoading={() => <StatusBox title="正在读取学校原文" busy />}
        renderError={() => <StatusBox title="学校网页暂时无法访问" action={{ title: '重试', run: retry }} />} />
      <Button title="用浏览器打开学校原文" icon="open-outline" onPress={() => { void openLink(original, true); }} />
    </> : <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
      {state.type === 'loading' && <StatusBox title="正在读取公告详情" busy />}
      {state.type === 'error' && <StatusBox title="未能获取公告" action={{ title: '重试', run: retry }}>{state.message}</StatusBox>}
      {result && <>
        <View style={s.articleCard}>
          <View style={s.metaBadges}>
            {result.sourceName ? <Text style={s.sourceBadge}>{result.sourceName}</Text> : null}
            <View style={s.dateRow}>
              <Icon name="calendar-outline" size={13} color={colors.muted} />
              <Text style={s.date}>发布日期 {result.publishedAt ?? '未标注'}</Text>
            </View>
          </View>
          <Text style={s.title} accessibilityRole="header" testID="detail-title">{result.title}</Text>
          <View style={s.divider} />
          {!!result.content?.trim()
            ? <Text selectable style={s.text} testID="detail-body">{result.content}</Text>
            : <StatusBox title={result.attachments.length ? '此公告以附件发布' : '公告正文暂不可用'} icon="document-text-outline">
                可通过学校官网查看原文。
              </StatusBox>}
        </View>
        {result.attachments.length > 0 && <>
          <Text accessibilityRole="header" style={styles.sectionTitle}>相关附件</Text>
          {result.attachments.map((attachment, index) => (
            <MotionPressable key={attachment.url + index} accessibilityRole="link"
              style={s.attachment} scaleTo={0.985}
              onPress={() => { void openLink(attachment.url); }} testID={`attachment-${index}`}>
              <View style={s.attachIcon}><Icon name="attach-outline" size={18} color={colors.forest} /></View>
              <Text style={s.attachmentName}>{attachment.name || `附件 ${index + 1}`}</Text>
              <Icon name="open-outline" size={15} color={colors.muted} />
            </MotionPressable>
          ))}
        </>}
      </>}
    </ScrollView>}
    {result && <View style={s.bottom}>
      <Button title="打开官网原文" icon="open-outline" testID="open-official" onPress={() => { void openLink(result.sourceUrl, true); }} />
    </View>}
  </View>;
}

const s = StyleSheet.create({
  top: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 20, paddingVertical: 10 },
  topTitle: { fontSize: 17, fontWeight: '700', color: colors.ink },
  articleCard: {
    backgroundColor: colors.white, borderRadius: 22, borderWidth: 1, borderColor: colors.line,
    padding: 20, gap: 14,
    boxShadow: '0 2px 12px rgba(24,24,27,0.03)',
  },
  metaBadges: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  sourceBadge: {
    fontSize: 11.5, fontWeight: '700', color: colors.forest,
    backgroundColor: colors.soft, paddingHorizontal: 9, paddingVertical: 3.5, borderRadius: 12,
  },
  dateRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  date: { fontSize: 12, color: colors.muted, fontWeight: '600' },
  title: { fontSize: 22, lineHeight: 31, fontWeight: '800', color: colors.ink, letterSpacing: -0.3 },
  divider: { height: StyleSheet.hairlineWidth, backgroundColor: colors.line },
  text: { color: colors.inkSoft, fontSize: 15.5, lineHeight: 27 },
  attachment: {
    minHeight: 52, backgroundColor: colors.white, borderRadius: 16,
    borderWidth: 1, borderColor: colors.line, paddingHorizontal: 13, paddingVertical: 10,
    flexDirection: 'row', alignItems: 'center', gap: 10,
    boxShadow: '0 1px 6px rgba(24,24,27,0.025)',
  },
  attachIcon: { width: 32, height: 32, borderRadius: 10, backgroundColor: colors.soft, alignItems: 'center', justifyContent: 'center' },
  attachmentName: { flex: 1, color: colors.ink, fontSize: 14, fontWeight: '600' },
  bottom: { paddingHorizontal: 20, paddingVertical: 10, borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.line, backgroundColor: colors.paper },
});
