import { useCallback, useRef, useState } from 'react';
import { Alert, Text, View } from 'react-native';
import { errorMessage, type CampusApi } from './api';
import { c, Field, Panel, ReadError, sourceTime, useCampusRead } from './campusUi';
import type { UserMemory } from './contracts';
import { Button, StatusBox, styles } from './ui';

/** Manage only api's current user's preferences while active; writes require explicit button confirmation. */
export function MemoryPanel({ api, active }: { api: CampusApi; active: boolean }) {
  const load = useCallback((signal: AbortSignal) => api.memories(signal), [api]);
  const { state, retry } = useCampusRead(active, load);
  const [editing, setEditing] = useState<UserMemory | null>(null);
  const [value, setValue] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);

  /** Execute action once, refresh owned rows after acknowledgement, and display failures without inferred success. */
  async function run(action: () => Promise<unknown>) {
    if (pending.current) return;
    pending.current = true; setBusy(true); setMessage('');
    try { await action(); setMessage('操作已完成。'); setEditing(null); setValue(''); retry(); }
    catch (error) { setMessage(errorMessage(error)); }
    finally { pending.current = false; setBusy(false); }
  }

  /** Ask the user to delete id or explicitly clear all; no write occurs until the confirmation tap. */
  function remove(id: string | null) {
    Alert.alert(id ? '删除这条记忆？' : '清空所有长期记忆？', '删除后，后续对话不会再读取这些偏好。', [
      { text: '保留', style: 'cancel' },
      { text: '确认删除', style: 'destructive', onPress: () => { void run(() => api.deleteMemory(id)); } },
    ]);
  }

  return <Panel>
    <Text style={styles.sectionTitle}>AI 长期记忆</Text>
    <Text style={styles.subtitle}>可查看和管理已保存的偏好。基础档案显示在工作台顶部。</Text>
    {state.type === 'loading' && <StatusBox title="读取我的记忆" busy />}
    {state.type === 'error' && <ReadError error={state.message} retry={retry} />}
    {state.type === 'ready' && (state.data.length ? state.data.map(row => <View key={row.memoryId}>
      <Text style={c.label}>{row.memoryValue.join('、')}</Text>
      <Text style={styles.subtitle}>来源 {row.source} · 更新于 {sourceTime(row.updatedAt)}</Text>
      <View style={c.row}>
        <Button title="修改" quiet disabled={busy} onPress={() => { setEditing(row); setValue(row.memoryValue.join('\n')); }} />
        <Button title="删除" quiet disabled={busy} onPress={() => remove(row.memoryId)} />
      </View>
    </View>) : <Text style={styles.subtitle}>还没有保存长期偏好。</Text>)}
    {editing && <><Field value={value} onChangeText={setValue} multiline maxLength={300} placeholder="例如：计算机竞赛（每行一项）" accessibilityLabel="我的活动偏好" />
    <Button title="确认更新这条记忆" disabled={busy || !value.trim()} onPress={() => {
      void run(() => api.saveMemory({ memoryType: editing.memoryType,
        memoryKey: editing.memoryKey, memoryValue: value.split('\n').map(v => v.trim()).filter(Boolean),
        expiresAt: editing?.expiresAt }));
    }} />
    <Button title="取消修改" quiet onPress={() => { setEditing(null); setValue(''); }} /></>}
    {state.type === 'ready' && state.data.length > 0 && <Button title="清空所有记忆" quiet disabled={busy} onPress={() => remove(null)} />}
    {message ? <Text style={styles.subtitle}>{message}</Text> : null}
  </Panel>;
}
