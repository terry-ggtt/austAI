import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Linking, ScrollView, StyleSheet, Text, View } from 'react-native';
import { CameraView, useCameraPermissions, type BarcodeScanningResult } from 'expo-camera';
import { parseSecondClassQr, type SecondQrResult } from './secondQr';
import { Button, colors, IconButton, StatusBox, styles } from './ui';

const scanResultCopy: Record<SecondQrResult, { title: string; description: string }> = {
  OFFICIAL_URL: {
    title: '已识别为第二课堂官方链接',
    description: '打开后将进入第二课堂官方首页。当前版本仅支持打开官方平台，请在平台内继续办理。',
  },
  UNKNOWN_CONTENT: {
    title: '已识别二维码，但暂未识别其业务类型',
    description: '当前版本尚未接入该类型的自动签到协议。如需签到，请通过第二课堂官方平台完成。',
  },
  UNTRUSTED_URL: { title: '无法打开此链接', description: '请扫描第二课堂官方 HTTPS 链接，或重新扫描。' },
  INVALID_CONTENT: { title: '二维码内容无效', description: '请检查二维码是否完整，或重新扫描。' },
};

export function SecondClassQrScanner({ back, openPortal }: { back: () => void; openPortal: () => void }) {
  const [permission, requestPermission, refreshPermission] = useCameraPermissions({ get: false });
  const asked = useRef(false);
  const pendingPermission = useRef(false);
  const opening = useRef(false);
  const locked = useRef(false);
  const foregroundRef = useRef(AppState.currentState === 'active' || AppState.currentState == null);
  const attemptRef = useRef(0);
  const [attempt, setAttempt] = useState(0);
  const [foreground, setForeground] = useState(foregroundRef.current);
  const [asking, setAsking] = useState(false);
  const [permissionError, setPermissionError] = useState(false);
  const [cameraError, setCameraError] = useState(false);
  const [result, setResult] = useState<SecondQrResult>();

  const ask = useCallback(async () => {
    if (pendingPermission.current) return;
    pendingPermission.current = true;
    setAsking(true);
    setPermissionError(false);
    try { await requestPermission(); }
    catch { setPermissionError(true); }
    finally { pendingPermission.current = false; setAsking(false); }
  }, [requestPermission]);

  useEffect(() => {
    let mounted = true;
    function checkPermission() {
      if (pendingPermission.current) return;
      void refreshPermission().then(() => { if (mounted) setPermissionError(false); })
        .catch(() => { if (mounted) setPermissionError(true); });
    }
    foregroundRef.current = AppState.currentState === 'active' || AppState.currentState == null;
    setForeground(foregroundRef.current);
    if (foregroundRef.current) checkPermission();
    const listener = AppState.addEventListener('change', next => {
      const active = next === 'active';
      foregroundRef.current = active;
      if (!active) setAttempt(++attemptRef.current);
      setForeground(active);
      if (active) checkPermission();
    });
    return () => { mounted = false; foregroundRef.current = false; listener.remove(); };
  }, [refreshPermission]);

  useEffect(() => {
    if (foreground && permission && !permission.granted && permission.canAskAgain && !asked.current) {
      asked.current = true;
      void ask();
    }
  }, [foreground, permission, ask]);

  function scan({ type, data }: BarcodeScanningResult) {
    if (type !== 'qr' || locked.current || !foregroundRef.current || attempt !== attemptRef.current) return;
    locked.current = true;
    setResult(parseSecondClassQr(data));
  }

  function rescan() {
    setAttempt(++attemptRef.current);
    locked.current = false;
    opening.current = false;
    setResult(undefined);
    setCameraError(false);
  }

  function openOfficialHome() {
    if (opening.current || (result !== 'OFFICIAL_URL' && result !== 'UNKNOWN_CONTENT')) return;
    opening.current = true;
    openPortal();
  }

  const showCamera = foreground && permission?.granted && !asking && !result && !cameraError;
  return <View style={styles.root} testID="second-qr-scanner">
    <View style={s.header}>
      <IconButton label="返回二课活动" name="arrow-back" onPress={back} />
      <Text accessibilityRole="header" style={styles.sectionTitle}>扫描二维码</Text>
    </View>
    <ScrollView contentContainerStyle={s.content}>
      {result ? <View style={s.result}>
        <StatusBox title={scanResultCopy[result].title}>{scanResultCopy[result].description}</StatusBox>
        {(result === 'OFFICIAL_URL' || result === 'UNKNOWN_CONTENT') && <Button
          title={result === 'OFFICIAL_URL' ? '打开第二课堂' : '打开官方平台'} icon="globe-outline"
          onPress={openOfficialHome} testID="second-qr-open-official" />}
        <Button title="重新扫描" quiet onPress={rescan} testID="second-qr-rescan" />
      </View> : cameraError ? <StatusBox title="相机暂时不可用" action={{ title: '重新扫描', run: rescan }}>
        请关闭正在使用相机的其他应用后重试。
      </StatusBox> : permissionError && !permission?.granted ? <StatusBox title="暂时无法读取相机权限"
        action={{ title: '重试', run: () => void ask() }}>也可返回二课活动页打开官方平台。</StatusBox>
        : !permission || asking ? <StatusBox title="正在检查相机权限" busy />
        : !permission.granted ? <StatusBox title="扫码需要相机权限" action={permission.canAskAgain
          ? { title: '允许使用相机', run: () => void ask() }
          : { title: '打开系统设置', run: () => { void Linking.openSettings().catch(() => setPermissionError(true)); } }}>
          授权后即可扫描第二课堂二维码。
        </StatusBox> : showCamera ? <>
          <View style={s.preview}>
            <CameraView key={attempt} style={StyleSheet.absoluteFill} facing="back"
              barcodeScannerSettings={{ barcodeTypes: ['qr'] }} onBarcodeScanned={scan}
              onMountError={() => {
                if (!foregroundRef.current || attempt !== attemptRef.current || locked.current) return;
                locked.current = true;
                setCameraError(true);
              }} />
            <View pointerEvents="none" style={[StyleSheet.absoluteFill, s.aim]}><View style={s.frame} /></View>
          </View>
          <Text style={s.instruction}>将二维码放入框内即可识别。</Text>
          <Text style={styles.subtitle}>相机仅用于扫码，二维码原文不会保存。</Text>
        </> : <StatusBox title="扫码已暂停">返回前台后可继续扫描。</StatusBox>}
      <Button title="返回二课活动" quiet onPress={back} />
    </ScrollView>
  </View>;
}

const s = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12 },
  content: { padding: 16, paddingBottom: 24, gap: 14 },
  preview: { width: '100%', aspectRatio: 4 / 5, maxHeight: 420, borderRadius: 18, overflow: 'hidden', backgroundColor: colors.ink },
  aim: { alignItems: 'center', justifyContent: 'center' },
  frame: { width: '66%', maxWidth: 230, aspectRatio: 1, borderColor: colors.white, borderWidth: 3, borderRadius: 14 },
  instruction: { textAlign: 'center', color: colors.ink, fontWeight: '700' },
  result: { gap: 10 },
});
