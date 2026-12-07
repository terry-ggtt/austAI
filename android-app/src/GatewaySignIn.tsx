import { useEffect, useRef, useState } from 'react';
import { Alert, Image, Keyboard, ScrollView, StyleSheet, Text, View } from 'react-native';
import { createApi, errorMessage, type CampusApi } from './api';
import { Field, Panel } from './campusUi';
import { gatewayAuthorization, type Endpoints } from './network';
import { Button, colors, IconButton, StatusBox, styles } from './ui';

/** Enter a public gateway directly, or verify an operator-issued pilot account when access is restricted. */
export function GatewaySignIn({ endpoints, onSignIn }: { endpoints: Endpoints; onSignIn: (api: CampusApi) => void }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  const request = useRef<AbortController | null>(null);
  const [checkingGateway, setCheckingGateway] = useState(true);
  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => {
    const controller = new AbortController();
    const client = createApi(endpoints);
    client.colleges(controller.signal).then(
      () => { if (!controller.signal.aborted) onSignIn(client); },
      () => { if (!controller.signal.aborted) setCheckingGateway(false); },
    );
    return () => controller.abort();
  }, [endpoints, onSignIn]);

  /** Check the account with a safe GET and clear the entry fields by leaving this screen on success. */
  async function submit() {
    if (request.current || !username || !password) return;
    const controller = new AbortController();
    request.current = controller;
    setFailure('');
    setBusy(true);
    Keyboard.dismiss();
    try {
      const client = createApi(endpoints, undefined, undefined, gatewayAuthorization(username.trim(), password));
      await client.colleges(controller.signal);
      if (!controller.signal.aborted) onSignIn(client);
    } catch (error) {
      if (!controller.signal.aborted) setFailure(errorMessage(error));
    } finally {
      if (!controller.signal.aborted) setBusy(false);
      request.current = null;
    }
  }

  if (checkingGateway) return <View style={styles.content}><StatusBox title="正在连接青途" busy /></View>;

  return <ScrollView style={styles.root} keyboardShouldPersistTaps="handled" contentContainerStyle={s.container}>
    <View style={s.hero}>
      <Image source={require('../assets/icon.png')} style={s.brand} accessibilityLabel="青途" />
      <Text accessibilityRole="header" style={styles.title}>登录青途</Text>
      <Text style={s.sub}>请使用管理员发放的试用账号访问校园智能助手。关闭应用后需重新验证。</Text>
    </View>
    <Panel>
      <Field placeholder="试用账号" accessibilityLabel="试用账号" autoCapitalize="none"
        autoCorrect={false} maxLength={64} value={username} onChangeText={setUsername} />
      <View style={s.passwordRow}><Field style={{ flex: 1 }} placeholder="试用密码" accessibilityLabel="试用密码" secureTextEntry={!passwordVisible}
        autoCapitalize="none" maxLength={128} value={password} onChangeText={setPassword} onSubmitEditing={() => { void submit(); }} />
        <IconButton name={passwordVisible ? 'eye-off-outline' : 'eye-outline'} label={passwordVisible ? '隐藏密码' : '显示密码'}
          onPress={() => setPasswordVisible(visible => !visible)} />
      </View>
      {failure ? <StatusBox title="无法登录">{failure}</StatusBox> : null}
      <Button title={busy ? '正在验证…' : '登录'} busy={busy} disabled={busy || !username || !password}
        onPress={() => { void submit(); }} />
      <Button title="隐私与内测说明" quiet onPress={() => Alert.alert('隐私与内测说明',
        '继续登录表示同意使用本人账号参与封闭测试。教务和二课授权用于查询本人数据。AI 问题、图片和工具结果可能发送至模型服务商。可在「我的」退出授权，或联系管理员申请清理服务端个人数据。')} />
    </Panel>
  </ScrollView>;
}

const s = StyleSheet.create({
  container: { flexGrow: 1, justifyContent: 'center', paddingHorizontal: 20, paddingVertical: 24, gap: 18 },
  hero: { alignItems: 'center', gap: 6 },
  brand: { width: 64, height: 64, borderRadius: 16, marginBottom: 6 },
  passwordRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  sub: { fontSize: 13, lineHeight: 20, color: colors.muted, textAlign: 'center', paddingHorizontal: 8 },
});
