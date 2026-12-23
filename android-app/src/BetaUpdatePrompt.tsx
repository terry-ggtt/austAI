import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, AppState, DeviceEventEmitter, Modal, NativeModules, StyleSheet, Text, View } from 'react-native';
import { errorMessage, type CampusApi } from './api';
import { betaUpdateProgressEvent, readBetaUpdateProgress, updateSize } from './betaUpdateProgress';
import type { BetaUpdate } from './contracts';
import { Button, colors, radius, spacing, styles } from './ui';

type Installer = {
  install(code: number, size: number, digest: string, header: string): Promise<'INSTALLER' | 'PERMISSION' | 'READY'>;
  canInstall(): Promise<boolean>;
};
const installer = NativeModules.AustUpdater as Installer | undefined;

/** Checks once at startup after connecting to the gateway and supports a manual check from the account screen. */
export function BetaUpdatePrompt({ api, currentVersion, manualCheck }: {
  api: CampusApi; currentVersion: number; manualCheck: number;
}) {
  const [metadata, setMetadata] = useState<BetaUpdate | null>(null);
  const [visible, setVisible] = useState(false);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [readyDigest, setReadyDigest] = useState<string>();
  const [message, setMessage] = useState('');
  const activeUpdate = useRef<BetaUpdate | null>(null);
  const [progress, setProgress] = useState<ReturnType<typeof readBetaUpdateProgress>>(null);
  const pendingPermission = useRef<BetaUpdate | null>(null);
  const appliedManualCheck = useRef(0);

  useEffect(() => {
    const controller = new AbortController();
    const manual = manualCheck !== appliedManualCheck.current;
    appliedManualCheck.current = manualCheck;
    if (manual) {
      setVisible(true);
      setLoading(true);
      setMetadata(null);
      setMessage('');
    }
    const check = () => void api.latestBetaUpdate(currentVersion, controller.signal).then(update => {
      if (controller.signal.aborted) return;
      setMetadata(update);
      if (update) { setMessage(''); setVisible(true); }
      else if (manual) setMessage('暂无可用更新。');
    }).catch(error => {
      if (manual && !controller.signal.aborted) setMessage(errorMessage(error) || '暂时无法检查更新。');
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    const timer = manual ? undefined : setTimeout(check, 3000);
    if (manual) check();
    return () => { clearTimeout(timer); controller.abort(); };
  }, [api, currentVersion, manualCheck]);

  useEffect(() => {
    const subscription = DeviceEventEmitter.addListener(betaUpdateProgressEvent, (event: unknown) => {
      if (!activeUpdate.current) return;
      const next = readBetaUpdateProgress(event, activeUpdate.current);
      if (next) setProgress(previous =>
        previous && (previous.phase === 'verifying' || next.downloadedBytes < previous.downloadedBytes) ? previous : next);
    });
    return () => subscription.remove();
  }, []);

  /** Start one download or reopen the native installer for an already verified file. */
  const install = useCallback(async (update: BetaUpdate) => {
    if (!installer || activeUpdate.current) return;
    activeUpdate.current = update;
    pendingPermission.current = null;
    setProgress(null);
    setMessage('');
    setBusy(true);
    try {
      const result = await api.applyBetaUpdate(update, (...args) => installer.install(...args));
      setReadyDigest(update.sha256);
      if (result === 'READY') {
        setMessage('更新已下载并通过校验，可以安装了。');
      } else if (result === 'PERMISSION') {
        pendingPermission.current = update;
        setMessage('请在系统设置中允许青途安装应用，返回后继续。');
      } else setMessage('已打开 Android 安装界面，请按系统提示完成更新。');
    } catch {
      setMessage('下载、校验或打开安装界面失败，请重试。');
    } finally {
      setBusy(false);
      activeUpdate.current = null;
    }
  }, [api]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => {
      const update = pendingPermission.current;
      if (state !== 'active' || !update || !installer) return;
      pendingPermission.current = null;
      void installer.canInstall().then(allowed => {
        if (allowed) void install(update);
      }).catch(() => setMessage('无法读取安装权限，可点击立即更新重试。'));
    });
    return () => subscription.remove();
  }, [install]);

  const close = () => {
    if (activeUpdate.current) return;
    pendingPermission.current = null;
    setVisible(false);
  };
  return <Modal transparent visible={visible} animationType="fade" onRequestClose={close}>
    <View style={s.shade}>
      <View style={s.dialog}>
        <Text accessibilityRole="header" style={styles.sectionTitle}>{metadata ? '青途有新版本' : '检查更新'}</Text>
        {metadata && <Text style={styles.subtitle}>
          {metadata.versionName} · {updateSize(metadata.size)}
        </Text>}
        {!!metadata?.releaseNotes && <Text style={styles.subtitle}>{metadata.releaseNotes}</Text>}
        {loading && <Text style={styles.subtitle}>正在检查版本…</Text>}
        {!!message && <Text accessibilityLiveRegion="polite" style={styles.subtitle}>{message}</Text>}
        {metadata && !installer && <Text style={styles.subtitle}>当前安装包缺少 Android 更新组件。</Text>}
        {busy && (progress ? <View style={s.progress}>
          <View style={s.progressHeader}>
            <Text style={s.progressTitle}>{progress.phase === 'verifying' ? '正在校验安装包…' : '正在下载更新'}</Text>
            <Text style={s.percent}>{progress.percent}%</Text>
          </View>
          <View style={s.track} accessibilityRole="progressbar" accessibilityLabel="更新下载进度"
            accessibilityValue={{ min: 0, max: 100, now: progress.percent }} testID="beta-download-progress">
            <View style={[s.fill, { width: `${progress.percent}%` }]} />
          </View>
          <Text style={s.size}>{updateSize(progress.downloadedBytes)} / {updateSize(progress.totalBytes)}</Text>
        </View> : <View style={s.preparing}>
          <ActivityIndicator color={colors.forest} />
          <Text style={styles.subtitle}>正在准备更新…</Text>
        </View>)}
        {busy && progress?.phase === 'downloading' && <Text style={styles.subtitle}>可以切换到其他应用，下载完成后回到青途安装。</Text>}
        {metadata && !!installer && !busy && <Button title={readyDigest === metadata.sha256 ? '继续安装' : '立即更新'}
          testID="install-beta-update" onPress={() => { void install(metadata); }} />}
        <Button title={metadata ? '稍后' : '关闭'} quiet disabled={busy} onPress={close} />
      </View>
    </View>
  </Modal>;
}

const s = StyleSheet.create({
  shade: { flex: 1, backgroundColor: 'rgba(0,0,0,0.38)', justifyContent: 'center', padding: spacing.xl },
  dialog: { backgroundColor: colors.white, borderRadius: radius.card, padding: spacing.xl, gap: spacing.md,
    width: '100%', maxWidth: 420, alignSelf: 'center' },
  preparing: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  progress: { gap: spacing.sm },
  progressHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  progressTitle: { flex: 1, color: colors.ink, fontSize: 14, fontWeight: '700' },
  percent: { color: colors.forestDeep, fontSize: 16, fontWeight: '800', fontVariant: ['tabular-nums'] },
  track: { height: 8, borderRadius: radius.pill, overflow: 'hidden', backgroundColor: colors.soft },
  fill: { height: '100%', borderRadius: radius.pill, backgroundColor: colors.forest },
  size: { color: colors.muted, fontSize: 13, fontVariant: ['tabular-nums'] },
});
