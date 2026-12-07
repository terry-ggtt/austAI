import { useRef, useState } from 'react';
import { Alert, ScrollView, Text, View } from 'react-native';
import { errorMessage, type CampusApi } from './api';
import { c, Panel, ReadError, sourceTime, StatusBadge, useCampusRead } from './campusUi';
import type { AssistantCourse } from './contracts';
import { Button, IconButton, StatusBox, styles } from './ui';

/** Reads audit entries and lets the user explicitly revoke an active assistant course. */
export function AssistantCourseHistory({ api, back, changed }: { api: CampusApi; back: () => void; changed: (day?: string) => void }) {
  const rows = useCampusRead(true, api.assistantCourses);
  const current = useRef<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  async function revoke(row: AssistantCourse) {
    if (current.current) return;
    current.current = row.id; setBusy(true); setNotice('');
    try {
      const day = await api.revokeAssistant(row.id, row.dates);
      rows.retry(); changed(day); setNotice('课程已从课表移除。');
    } catch (error) { setNotice(errorMessage(error)); }
    finally { current.current = null; setBusy(false); }
  }
  return <ScrollView contentContainerStyle={styles.content}>
    <View style={c.row}><IconButton label="返回" name="arrow-back" onPress={back} />
      <Text style={styles.sectionTitle}>我的 AI 加课记录</Text></View>
    {rows.state.type === 'loading' && <StatusBox title="读取加课记录" busy />}
    {rows.state.type === 'error' && <ReadError error={rows.state.message} retry={rows.retry} />}
    {notice && <Text accessibilityLiveRegion="polite" style={styles.subtitle}>{notice}</Text>}
    {rows.state.type === 'ready' && (rows.state.data.length ? rows.state.data.map(row => <Panel key={row.id}>
      <Text style={styles.sectionTitle}>{row.name}</Text>
      <StatusBadge text={row.revokedAt ? '已撤销' : row.source === 'AI_IMAGE' ? 'AI 图片识别' : 'AI 文本添加'} />
      <Text style={styles.subtitle}>{[row.location, sourceTime(row.createdAt), row.dates.length ? row.dates.length + ' 次课' : ''].filter(Boolean).join(' · ')}</Text>
      {row.revokedAt ? <Text style={styles.subtitle}>撤销时间 {sourceTime(row.revokedAt)}</Text>
        : <Button quiet title={busy && current.current === row.id ? '正在撤销…' : '撤销课程'}
          disabled={busy} onPress={() => Alert.alert('撤销「' + row.name + '」？', '会移除这门课的所有 AI 课次。', [
            { text: '取消', style: 'cancel' }, { text: '撤销', style: 'destructive', onPress: () => { void revoke(row); } },
          ])} />}
    </Panel>) : <StatusBox title="暂无 AI 加课记录" />)}
  </ScrollView>;
}
