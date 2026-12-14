import { useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react';
import { Alert, AppState, Image, Keyboard, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { fetch as eventFetch } from 'expo/fetch';
import { prepareUploadImage } from './uploadImage';
import { AiCharacter, type AiMood } from './AiCharacter';
import { MotionPressable, MotionSurface } from './motion';
import { CourseOperationCard } from './CourseOperationCard';
import { LeaveAssistantCard } from './LeaveChatCards';
import { CourseBatchCard } from './CourseBatchCard';
import { CourseClarifyModal, type ClarifyTarget } from './CourseClarifyModal';
import { draftChanges, draftPatchApplied } from './courseDraftEditor';
import type { Platform } from './PlatformLogin';
import { answerNarrative, errorMessage, type CampusApi } from './api';
import type { CampusCard, Chat, DraftTimePatch, LeaveAction } from './contracts';
import type { ChatEvent } from './chatEvents';
import { AppError } from './network';
import { LinkCard, StatusBadge } from './campusUi';
import { RecommendedActivityCard } from './ActivitiesScreen';
import { visibleCampusCards } from './activityPresentation';
import { ChatMarkdown } from './ChatMarkdown';
import { openLink } from './DetailScreen';
import { periodTime } from './ClassroomGrid';
import { DraftCard, ManualCourseEditor } from './ManualCourse';
import { usePersona } from './personas';
import { colors, Icon, IconButton, NoticeRow, StatusBox, styles } from './ui';

const prompts: readonly { text: string; tag: string; icon: Parameters<typeof Icon>[0]['name'] }[] = [
  { text: '我今天有什么课？', tag: '今日课表', icon: 'calendar-outline' },
  { text: '这周有哪些二课活动？', tag: '二课活动', icon: 'school-outline' },
  { text: '明天淮南校区要带伞吗？', tag: '校区天气', icon: 'partly-sunny-outline' },
  { text: '我要请假', tag: '请假销假', icon: 'clipboard-outline' },
  { text: '图书馆几点关门？', tag: '校园指南', icon: 'library-outline' },
];

type Attachment = { uri: string; content: string };
type Turn = { id: number; question: string; attachment?: Attachment; draftTime?: import("./contracts").DraftTimePatch;
  draftAction?: import("./contracts").DraftAction } & (
  { status: 'waiting'; stage?: Extract<ChatEvent, { type: 'status' }>['stage']; delta?: string; cards?: CampusCard[]; streamError?: string }
  | { status: 'answered'; data: Chat }
  | { status: 'error'; message: string; interrupted?: boolean }
);

const stageLabel = {
  accepted: '服务器已接收请求', model: '正在理解请求', composing: '正在整理核验结果',
  vision: '正在识别图片', public_read: '正在查询公开来源',
  campus_read: '正在读取校园数据', campus_write: '正在提交并核对结果',
};

/** Returns a new opaque chat identifier for a conversation in the current application session. */
export function newConversationId() {
  return 'android-' + Date.now() + '-' + Math.random().toString(36).slice(2);
}

/**
 * Renders visible turns and sends the same chat ID for both image and text requests.
 * @param props API, navigation callbacks, authenticated chat ID and draft resume state.
 * @returns The chat screen with composer and latest course task.
 */
export function ChatScreen({ api, open, openCampus, openLeave, onCourseSaved, viewSchedule, authorize, resume, openPortal,
  chatId, restoredChat, onNewChat, active, close, leaveCompletion, retryLeaveCompletion, onLeaveCancelled }: {
  active: boolean; close: () => void;
  api: CampusApi; open: (id: number) => void; openCampus: (card: CampusCard) => void;
  openLeave: (action: LeaveAction) => void;
  onCourseSaved: (date: string) => void; viewSchedule: () => void;
  authorize: (platform: Platform, question?: string) => void;
  resume?: { question: string; sequence: number }; openPortal: () => void;
  chatId?: string; restoredChat: boolean; onNewChat: () => void;
  leaveCompletion?: { taskId: string; revision: string; error?: string };
  retryLeaveCompletion?: () => void;
  onLeaveCancelled?: () => void;
}) {
  const { persona, openPicker } = usePersona();
  const composer = useRef<ComposerHandle>(null);
  const [away, setAway] = useState(false);
  const [focused, setFocused] = useState(false);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [pending, setPending] = useState(false);
  const [attachment, setAttachment] = useState<Attachment>();
  const [imageError, setImageError] = useState('');
  const picking = useRef(false);
  const [preparingImage, setPreparingImage] = useState(false);
  const [upload, setUpload] = useState<number>();
  const [tipIndex, setTipIndex] = useState(0);
  const [cheered, setCheered] = useState(false);
  const [speakingPulse, setSpeakingPulse] = useState(false);
  const [clarifyTarget, setClarifyTarget] = useState<ClarifyTarget | null>(null);
  const [draftSaveError, setDraftSaveError] = useState('');
  const [draftFeedback, setDraftFeedback] = useState<{ revision?: string; rows: string[] }>();

  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const cheerTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const lastDraftTurnEntry = turns.findLast((turn): turn is Extract<Turn, { status: 'answered' }> =>
    turn.status === 'answered' && Boolean(turn.data.course_task || turn.data.course_action));
  const lastDraftTurn = lastDraftTurnEntry?.id;
  const lastLeaveTurn = turns.findLast(turn => turn.status === 'answered' && turn.data.leave_action?.kind === 'DRAFT')?.id;
  const conversation = useRef<string | null>(null);
  if (!conversation.current) conversation.current = newConversationId();
  const request = useRef<{ controller: AbortController; id: number } | null>(null);
  const history = useRef<ScrollView>(null);
  const followTail = useRef(true);
  const draggingHistory = useRef(false);

  function revealLatest() {
    followTail.current = true;
    setAway(false);
    history.current?.scrollToEnd({ animated: false });
  }

  function keepLatestVisible() {
    if (turns.length && followTail.current) history.current?.scrollToEnd({ animated: false });
  }
  const sequence = useRef(0);
  const lastResume = useRef<number | null>(null);

  useEffect(() => {
    const listener = AppState.addEventListener('change', state => {
      if (state === 'background') cancel('应用已切到后台，本次查询已取消。');
    });
    return () => {
      listener.remove();
      clearTimeout(timer.current);
      clearTimeout(cheerTimer.current);
      request.current?.controller.abort();
    };
  }, []);

  /** Interactive tap reaction on the AI character: smiles and cycles helpful tips. */
  function pokeCompanion() {
    setTipIndex(prev => (prev + 1) % persona.tips.length);
    setCheered(true);
    clearTimeout(cheerTimer.current);
    cheerTimer.current = setTimeout(() => setCheered(false), 1600);
  }

  /** Abort the in-flight turn and keep its question available for retry with the supplied message. */
  function cancel(message: string) {
    const active = request.current;
    if (!active) return;
    request.current = null;
    active.controller.abort();
    setPending(false);
    setUpload(undefined);
    if (active.id === 0) setDraftSaveError('草稿保存结果待核对，请重试。');
    else setTurns(previous => previous.map(turn => turn.id === active.id ? { ...turn, status: 'error', interrupted: true,
      message: turn.draftAction || turn.status === 'waiting' && turn.stage === 'campus_write'
        ? '已停止等待。操作可能已经提交，请先核对草稿或课表。' : message } : turn));
  }

  /** Select or photograph an image and retain its preview until sent or removed. */
  async function pick(camera: boolean) {
    if (picking.current || request.current) return;
    picking.current = true;
    setPreparingImage(true);
    setImageError('');
    try {
      if (camera && !(await ImagePicker.requestCameraPermissionsAsync()).granted) {
        setImageError('请在系统设置中允许使用相机，或从相册选择图片。');
        return;
      }
      const options: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'] };
      const result = camera ? await ImagePicker.launchCameraAsync(options) : await ImagePicker.launchImageLibraryAsync(options);
      const selected = result.assets?.[0];
      if (result.canceled || !selected) return;
      setAttachment(await prepareUploadImage(selected));
    } catch (error) {
      setImageError(errorMessage(error));
    } finally {
      picking.current = false;
      setPreparingImage(false);
    }
  }

  /**
   * Sends value or image to the current conversation and retains failed uploads for retry.
   * @param value User-visible chat message.
   * @param retryId Existing turn to replace on explicit retry.
   * @param image Optional attachment to upload with the message.
   * @param keepComposer Whether another unsent composer entry should be retained.
   * @returns Resolves after the turn is rendered or its error is shown.
   */
  async function send(value: string, retryId?: number, image?: Attachment, keepComposer = true,
    draftTime?: import("./contracts").DraftTimePatch, draftAction?: import("./contracts").DraftAction) {
    const text = value.trim() || (image ? '看看这张图片，告诉我主要内容' : '');
    if (!text || request.current) return;
    Keyboard.dismiss();
    setClarifyTarget(null);
    revealLatest();
    if (retryId === undefined) {
      if (!keepComposer) composer.current?.clear();
      if (image) setAttachment(undefined);
    }
    setImageError('');
    setUpload(image ? 0 : undefined);
    const controller = new AbortController();
    const id = retryId ?? ++sequence.current;
    request.current = { controller, id };
    setPending(true);
    const waiting: Turn = { id, question: text, attachment: image, draftTime, draftAction, status: 'waiting' };
    setTurns(previous => retryId === undefined ? [...previous, waiting].slice(-16)
      : previous.map(turn => turn.id === id ? waiting : turn));
    try {
      const data = await api.ask(text, chatId ?? conversation.current!, controller.signal, image?.content, percent => {
        if (!controller.signal.aborted) setUpload(percent);
      }, draftTime, draftAction, { transport: eventFetch, receive: event => {
        if (controller.signal.aborted || request.current?.controller !== controller) return;
        setTurns(previous => previous.map(turn => {
          if (turn.id !== id || turn.status !== 'waiting') return turn;
          switch (event.type) {
            case 'status': return { ...turn, stage: event.stage };
            case 'delta': return { ...turn, delta: (turn.delta ?? '') + event.text };
            case 'card': return { ...turn, cards: [...(turn.cards ?? []), event.card].slice(0, 12) };
            case 'error': return { ...turn, streamError: event.message };
          }
        }));
      } });
      if (image && data.outcome === 'ERROR') throw new AppError('server', data.answer);
      if (!controller.signal.aborted) {
        if (data.leave_action?.kind === 'DRAFT' && !data.leave_action.active) onLeaveCancelled?.();
        if (data.course_changed_on) onCourseSaved(data.course_changed_on);
        if (data.course_task?.changed_on) onCourseSaved(data.course_task.changed_on);
        setTurns(previous => previous.map(turn => turn.id === id ? { ...waiting,
          attachment: image ? { uri: image.uri, content: '' } : undefined, status: 'answered', data } : turn));
        setSpeakingPulse(true);
        clearTimeout(timer.current);
        timer.current = setTimeout(() => setSpeakingPulse(false), 2200);
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        const interrupted = !image && error instanceof AppError && error.kind === 'chat_interrupted';
        setTurns(previous => previous.map(turn => turn.id === id
          ? { ...waiting, status: 'error', message: errorMessage(error), interrupted } : turn));
      }
    } finally {
      if (!controller.signal.aborted) { setPending(false); setUpload(undefined); }
      if (request.current?.controller === controller) request.current = null;
    }
  }

  async function saveDraft(patch: DraftTimePatch) {
    const entry = lastDraftTurnEntry;
    const before = entry?.data.course_task;
    if (!entry || !before || request.current) return;
    const controller = new AbortController();
    const session = chatId ?? conversation.current!;
    request.current = { controller, id: 0 };
    setPending(true);
    setDraftSaveError('');
    try {
      const response = await api.ask('保存加课草稿修改', session, controller.signal, undefined, undefined, patch);
      let updated = response.course_task;
      if (response.tool_status === 'STALE_COURSE_CARD' || response.error_code === 'COURSE_DRAFT_SAVE_UNCONFIRMED') {
        // A previous response may have been lost. Read the draft before accepting a retry as saved.
        updated = (await api.ask('继续加课草稿', session, controller.signal)).course_task;
      }
      if (controller.signal.aborted) return;
      if (!draftPatchApplied(updated, patch)) throw new AppError('server', response.answer);
      setTurns(previous => previous.map(turn => turn.id === entry.id && turn.status === 'answered'
        ? { ...turn, data: { ...turn.data, outcome: 'ACTION', answer: '草稿已更新。请核对课程安排后检查冲突。',
          error_code: null, authorization_required: null, clarification_options: [], course_task: updated } } : turn));
      setDraftFeedback({ revision: updated.revision, rows: draftChanges(before, updated, patch.ids) });
      setClarifyTarget(null);
    } catch (error) {
      if (!controller.signal.aborted) setDraftSaveError(errorMessage(error));
    } finally {
      if (request.current?.controller === controller) {
        request.current = null;
        setPending(false);
      }
    }
  }

  useEffect(() => {
    if (!resume || resume.sequence === lastResume.current || pending) return;
    lastResume.current = resume.sequence;
    void send(resume.question);
  }, [resume, pending]);

  const latestTurn = turns.at(-1);
  const mood: AiMood = pending ? 'thinking'
    : cheered ? 'happy'
    : latestTurn?.status === 'error' ? 'alert'
    : speakingPulse ? 'speaking'
    : 'idle';

  const statusLine = latestTurn?.status === 'waiting' && latestTurn.stage ? stageLabel[latestTurn.stage]
    : pending ? '正在等待回复…'
    : latestTurn?.status === 'error' ? (latestTurn.draftAction || latestTurn.interrupted ? '结果待核对' : '刚才的查询遇到问题，可点击重试')
    : latestTurn?.status === 'answered' ? '已回复'
    : '在线 · 课表、二课、公告与校园服务';

  return <View style={styles.root} testID="chat-screen">
    {/* Live AI Companion Header Bar */}
    <View style={s.headerBar}>
      <IconButton name="arrow-back" label="返回" tone="ghost" onPress={close} testID="assistant-back" />
      <MotionPressable accessibilityRole="button" accessibilityLabel="切换或互动 AI 形象" onPress={openPicker} style={s.companionBadge}>
        <AiCharacter size={42} mood={mood} />
      </MotionPressable>
      <View style={s.headerCopy}>
        <View style={s.headerTitleRow}>
          <Text accessibilityRole="header" style={s.headerTitle} numberOfLines={1}>{persona.headerTitle}</Text>
          <View style={[s.statusDot, pending && s.statusDotThinking, latestTurn?.status === 'error' && s.statusDotAlert]} />
        </View>
        <Text style={s.headerSub} numberOfLines={1}>{statusLine}</Text>
      </View>
      <MotionPressable accessibilityRole="button" accessibilityLabel="切换 AI 形象" testID="open-persona-picker"
        onPress={openPicker} style={s.switchBtn} scaleTo={0.95}>
        <Icon name="color-palette-outline" size={14} color={persona.accent} />

      </MotionPressable>
      {(turns.length > 0 || restoredChat) && !pending && (
        <IconButton
          label={restoredChat ? "对话选项" : "开启新对话"}
          name="create-outline"
          tone="subtle"
          onPress={() => Alert.alert(restoredChat ? '对话选项' : '开启新对话？', '开启新对话会清除本页消息和未发送的内容。', [
            ...(restoredChat ? [{ text: '查找加课草稿', onPress: () => { void send('继续加课草稿'); } }] : []),
            { text: '取消', style: 'cancel' },
            { text: '新对话', onPress: () => {
              if (request.current) return;
              conversation.current = newConversationId();
              onNewChat();
              composer.current?.clear();
              setAttachment(undefined);
              setImageError('');
              setClarifyTarget(null);
              setDraftFeedback(undefined);
              setTurns([]);
              setAway(false);
              followTail.current = true;
            } },
          ])}
        />
      )}
    </View>

    <ScrollView keyboardDismissMode="on-drag" ref={history} style={s.history} contentContainerStyle={s.scrollContent} keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
      onLayout={keepLatestVisible}
      onScrollBeginDrag={() => { draggingHistory.current = true; }}
      onScrollEndDrag={() => { draggingHistory.current = false; }}
      onMomentumScrollBegin={() => { draggingHistory.current = true; }}
      onMomentumScrollEnd={() => { draggingHistory.current = false; }}
      scrollEventThrottle={16} onScroll={({ nativeEvent: { contentOffset, contentSize, layoutMeasurement } }) => {
        const nearEnd = contentSize.height - contentOffset.y - layoutMeasurement.height < 100;
        // Keyboard and composer resizing can change the distance without a user scroll.
        if (!nearEnd && !draggingHistory.current) return;
        if (nearEnd !== followTail.current) {
          followTail.current = nearEnd;
          setAway(!nearEnd);
        }
      }}
      onContentSizeChange={keepLatestVisible}>

      {turns.length === 0 && <>
        <MotionSurface style={s.stageCard}>
          <View style={s.stageTop}>
            <MotionPressable accessibilityRole="button" accessibilityLabel="轻触学伴切换提示" onPress={pokeCompanion} scaleTo={0.94}>
              <AiCharacter size={98} mood={cheered ? 'happy' : 'idle'} />
            </MotionPressable>
            <View style={s.speechBubble}>
              <View style={s.speechTopRow}>
                <Text style={[s.speechTag, { color: persona.accent }]}>{persona.badge}</Text>
                <Text accessibilityRole="button" onPress={openPicker} style={s.changeInline}>共6款可换 ›</Text>
              </View>
              <Text style={s.speechText}>{persona.tips[tipIndex % persona.tips.length]}</Text>
            </View>
          </View>
          <View style={s.stageDivider} />
          <View style={s.stageHeadingRow}>
            <Text style={styles.sectionTitle}>今天想了解什么？</Text>
            <Text style={s.stageHint}>点击即问</Text>
          </View>
        </MotionSurface>

        <View style={s.promptList}>
          {prompts.map(({ text, tag, icon }, index) => {
            return (
              <MotionPressable accessibilityRole="button" key={text} testID={`prompt-${index}`}
                style={s.prompt} onPress={() => { void send(text); }} scaleTo={0.985}>
                <View style={s.promptIcon}><Icon name={icon} size={16} color={colors.forest} /></View>
                <View style={s.promptBody}>
                  <Text style={s.promptText}>{text}</Text>
                </View>
                <Text style={s.promptTag}>{tag}</Text>
                <Icon name="arrow-up-outline" size={14} color={colors.muted} />
              </MotionPressable>
            );
          })}
        </View>
      </>}

      {turns.map(turn => (
        <View key={turn.id} style={s.turn}>
          <View style={s.question}>
            {turn.attachment && <Image source={{ uri: turn.attachment.uri }} style={s.thumbnail} accessibilityLabel="已发送图片" />}
            <Text selectable style={s.questionText}>{turn.question}</Text>
          </View>
          {turn.status === 'waiting' && <>
            <StatusBox title={turn.attachment && upload !== undefined
              ? (upload < 100 ? '上传图片 ' + upload + '%' : '图片已上传，正在识别')
              : (turn.stage ? stageLabel[turn.stage] : '正在等待服务器回复')} busy
              action={{ title: '停止等待', run: () => cancel('已停止等待，涉及提交时请查看对应页面的最新状态。') }} />
            {(turn.delta || turn.streamError || turn.cards?.length) ? <View style={s.answer}>
              {turn.delta && <ChatMarkdown value={turn.delta} official={new Set()} />}
              {turn.streamError && <Text style={styles.subtitle}>{turn.streamError}</Text>}
              {turn.cards?.map((card, index) => <Text key={card.id + ':' + index} style={styles.subtitle}>{card.title}</Text>)}
            </View> : null}
          </>}
          {turn.status === 'error' && <StatusBox title={turn.draftAction || turn.interrupted ? '结果待核对' : '查询失败'} action={turn.draftAction
            ? { title: '核对草稿', run: () => { void send('继续加课草稿'); } }
            : turn.interrupted ? undefined : { title: '重试', run: () => { void send(turn.question, turn.id, turn.attachment, false, turn.draftTime); } }}>
            {turn.message}
          </StatusBox>}
          {turn.status === 'answered' && <>
            <AgentAnswer openPortal={openPortal} api={api} data={turn.data} open={open} openCampus={openCampus} openLeave={openLeave}
              showLeaveDraft={!pending && lastLeaveTurn === turn.id && !(turn.data.leave_action?.kind === 'DRAFT'
                && leaveCompletion && leaveCompletion.taskId === turn.data.leave_action.task_id && leaveCompletion.revision === turn.data.leave_action.task_revision)}
              cancelLeaveDraft={() => void send('取消请假草稿')} authorize={platform => authorize(platform, turn.question)} />
            {turn.data.authorization_required && <StatusBox title="此查询需要平台授权" action={{
              title: turn.data.authorization_required === 'ACADEMIC' ? '前往教务登录' : turn.data.authorization_required === 'CPDAILY' ? '前往今日校园授权' : '前往二课登录',
              run: () => authorize(turn.data.authorization_required!, turn.data.course_task && !turn.data.course_action ? undefined : turn.question),
            }} />}
            {turn.data.course_operation && latestTurn?.id === turn.id && !pending && <CourseOperationCard key={turn.data.course_operation.id}
              api={api} operation={turn.data.course_operation} onChanged={onCourseSaved}
              onCancel={id => { void send(`取消课程操作 #${id}`); }} />}
            {turn.data.course_task && !turn.data.course_action && lastDraftTurn === turn.id && <CourseBatchCard task={turn.data.course_task}
              editable={!pending && latestTurn?.id === turn.id && turn.data.course_task.error !== 'DRAFT_STATUS_UNCONFIRMED'
                && !turn.data.warnings.some(warning => warning.code === 'CONVERSATION_STORAGE_DEGRADED')}
              send={text => { void send(text); }}
              onDraftAction={action => { void send(action.action === 'CONFIRM' ? '确认添加课程' : '取消加课草稿',
                undefined, undefined, false, undefined, action); }}
              openPicker={target => { setDraftSaveError(''); setClarifyTarget(target); }}
              changes={draftFeedback?.revision && draftFeedback.revision === turn.data.course_task.revision ? draftFeedback.rows : undefined}
              viewSchedule={viewSchedule} />}
          </>}
        </View>
      ))}
      {leaveCompletion?.error && <StatusBox title="请假草稿结束状态待同步"
        action={retryLeaveCompletion ? { title: '重试同步', run: retryLeaveCompletion } : undefined}>
        {leaveCompletion.error}
      </StatusBox>}
    </ScrollView>

    {away && turns.length > 0 && <MotionPressable testID="chat-jump-latest" accessibilityRole="button"
      style={s.jump} onPress={revealLatest}>
      <Icon name="arrow-down" color={colors.forest} size={16} />
      <Text style={s.jumpLabel}>回到最新消息</Text>
    </MotionPressable>}
    {!pending && !clarifyTarget && !focused && latestTurn?.status === 'answered' && !latestTurn.data.authorization_required
      && !latestTurn.data.warnings.some(warning => warning.code === 'CONVERSATION_STORAGE_DEGRADED')
      && !latestTurn.data.course_task && latestTurn.data.leave_action?.kind !== 'DRAFT'
      && latestTurn.data.clarification_options.length > 0 && (
      <View testID="clarification-options" style={s.choices}>
        {latestTurn.data.clarification_options.map((choice, index) => <MotionPressable
          key={index} accessibilityRole="button" accessibilityLabel={choice.label} testID={'clarification-choice-' + index}
          style={[s.choice, choice.kind === 'EDIT' && s.editChoice]} scaleTo={0.985} onPress={() => {
            if (choice.kind === 'EDIT') {
              composer.current?.edit(choice.message);
            } else {
              void send(choice.message, undefined, undefined, true);
            }
          }}>
          <Text style={s.choiceLabel}>{choice.label}</Text>
          <Icon name={choice.kind === 'EDIT' ? 'create-outline' : 'arrow-forward-outline'} size={15} color={colors.forest} />
        </MotionPressable>)}
      </View>
    )}

    {clarifyTarget && lastDraftTurnEntry?.data.course_task && <CourseClarifyModal api={api}
      task={lastDraftTurnEntry.data.course_task} target={clarifyTarget} busy={pending} error={draftSaveError}
      onClose={() => setClarifyTarget(null)} onSave={patch => { void saveDraft(patch); }} />}

    {attachment && <View style={s.attachment}>
      <Image source={{ uri: attachment.uri }} style={s.previewThumb} accessibilityLabel="待发送图片预览" />
      <Text style={s.attachmentLabel}>已添加图片，可补充问题后发送</Text>
      <IconButton name="close" label="移除图片" tone="subtle" onPress={() => setAttachment(undefined)} />
    </View>}
    {preparingImage && <Text style={[styles.subtitle, { paddingHorizontal: 20 }]}>准备图片…</Text>}
    {!!imageError && <Text style={[styles.subtitle, { paddingHorizontal: 20, paddingBottom: 4 }]} accessibilityLiveRegion="polite">{imageError}</Text>}

    <ChatComposer ref={composer} name={persona.name} focused={focused} onFocusChange={next => {
      setFocused(next);
      if (next) revealLatest();
    }}
      pending={pending} preparingImage={preparingImage} hasImage={!!attachment} pick={pick}
      submit={text => { void send(text, undefined, attachment, false); }} />
  </View>;
}

type ComposerHandle = { clear: () => void; edit: (text: string) => void };

/** Keep each keystroke local so it cannot re-render the Markdown, cards or companion WebView. */
function ChatComposer({ ref, name, focused, onFocusChange, pending, preparingImage, hasImage, pick, submit }: {
  ref: Ref<ComposerHandle>; name: string; focused: boolean; onFocusChange: (next: boolean) => void;
  pending: boolean; preparingImage: boolean; hasImage: boolean;
  pick: (camera: boolean) => Promise<void>; submit: (text: string) => void;
}) {
  const [question, setQuestion] = useState('');
  const input = useRef<TextInput>(null);
  useImperativeHandle(ref, () => ({
    clear: () => setQuestion(''),
    edit: text => {
      if (text) setQuestion(text);
      input.current?.focus();
    },
  }), []);
  return (
    <View style={s.composerOuter}>
      <View style={[s.composer, focused && s.composerFocused]}>
        <IconButton label="添加图片" name="add" tone="subtle" disabled={pending || preparingImage} testID="chat-attachment"
          onPress={() => Alert.alert('添加图片', undefined, [
            { text: '从相册选择', onPress: () => { void pick(false); } },
            { text: '拍照', onPress: () => { void pick(true); } },
            { text: '取消', style: 'cancel' },
          ])} />
        <TextInput ref={input} value={question} onChangeText={setQuestion} maxLength={1000} multiline
          accessibilityLabel="输入消息" placeholder={`发消息给${name}…`} testID="chat-input"
          onFocus={() => onFocusChange(true)} onBlur={() => onFocusChange(false)}
          placeholderTextColor={colors.muted} style={s.input} />
        <IconButton label="发送" name="arrow-up" testID="chat-send" strong disabled={pending || preparingImage || (!question.trim() && !hasImage)}
          onPress={() => submit(question)} />
      </View>
    </View>
  );
}

/** Render Agent prose as text and use verified structured rows for notice navigation. */
function AgentAnswer({ api, data, open, openCampus, openPortal, openLeave, authorize, showLeaveDraft, cancelLeaveDraft }: {
  openPortal: () => void; api: CampusApi; data: Chat; open: (id: number) => void;
  openCampus: (card: CampusCard) => void; openLeave: (action: LeaveAction) => void;
  authorize: (platform: Platform) => void;
  showLeaveDraft: boolean; cancelLeaveDraft: () => void;
}) {
  const { persona } = usePersona();
  const [draftMode, setDraftMode] = useState<'preview' | 'edit' | 'cancelled' | 'saved'>('preview');
  const [showCoverage, setShowCoverage] = useState(false);
  const [showRooms, setShowRooms] = useState(false);
  const cards = visibleCampusCards(data);
  const rooms = cards.filter(card => card.classroom != null);
  const previewRooms = new Set(rooms.slice(0, 3));
  const shownCards = showRooms ? cards : cards.filter(card => !card.classroom || previewRooms.has(card));
  const noSource = data.outcome === 'NO_SOURCE' || data.coverage.status === 'NO_SOURCE';
  const narrative = answerNarrative(data.answer, new Set(data.notices.map(item => item.id)));
  const official = new Set([...data.citations.map(item => item.source_url),
    ...data.campus_cards.flatMap(card => card.official_url ? [card.official_url] : [])]);
  const leave = data.leave_action;
  return <>
    <View testID={noSource ? 'chat-no-source' : 'agent-answer'} accessibilityLiveRegion="polite" style={[s.answer, noSource && s.answerWarm]}>
      <View style={s.answerHeader}>
        <AiCharacter size={26} mood={noSource ? 'alert' : 'idle'} halo={false} />
        <Text style={s.answerAuthor}>{persona.name}</Text>
        {noSource && <View style={s.inline}><Icon name="link-outline" size={14} color={colors.warn} />
          <Text style={s.coverage}>来源尚未接入</Text></View>}
      </View>
      <ChatMarkdown value={narrative} official={official} />
      <View style={s.answerBadges}>
        {data.composition === 'TEMPLATE' && <StatusBadge text="开发模板" />}
        {data.warnings.some(warning => warning.code === 'MODEL_DISABLED') && <StatusBadge text="测试模式 · 未连接 DeepSeek" warning />}
        {data.composition === 'DATA_ONLY' && ['MATCHES', 'NO_MATCH', 'LIMITED_NO_MATCH'].includes(data.outcome) && !data.course_task && !data.public_sources.length && <StatusBadge text="平台查询结果" />}
        {data.warnings.filter(warning => warning.code === 'CONVERSATION_STORAGE_DEGRADED').map(warning =>
          <StatusBadge key={warning.code} text={warning.message} warning />)}
      </View>
    </View>
    {data.second_class_portal && <LinkCard icon="open-outline" title="打开第二课堂网页" meta="使用当前二课账号"
      onPress={openPortal} testID="assistant-second-class-portal" />}
    {leave && (leave.kind !== 'DRAFT' || showLeaveDraft) && <LeaveAssistantCard api={api} action={leave}
      openLeave={openLeave} authorize={authorize} cancelDraft={cancelLeaveDraft} />}
    {data.notices.length > 0 && <Text style={s.results}>{data.notices.some(item => item.registration_status) ? '官方竞赛' : '相关公告'}</Text>}
    {data.notices.map(item => <View key={item.id} style={s.noticeGroup}>
      <NoticeRow open={open} item={{
        id: item.id, title: item.title, sourceName: item.source_name, publishedAt: item.published_at,
        sourceUrl: item.source_url, collegeId: null,
      }} />
      <View style={s.noticeDetails}>
        {item.deadline ? <Text style={styles.subtitle}>
          报名截止 {item.deadline}{item.registration_status === 'CLOSED' ? ' · 已截止' :
            item.registration_status === 'NOT_STARTED' ? ' · 尚未开始报名' :
            item.registration_status === 'DEADLINE_TODAY' ? ' · 具体时刻未确认' : ''}
        </Text> : item.registration_status === 'UNKNOWN' && <Text style={styles.subtitle}>报名截止时间未确认</Text>}
        <Text accessibilityRole="link" style={s.noticeLink} onPress={() => { void openLink(item.source_url, true); }}>打开原文</Text>
      </View>
    </View>)}
    {data.public_sources.length > 0 && <Text style={s.results}>联网来源</Text>}
    {data.public_sources.map(source => <LinkCard key={source.url} icon="globe-outline" title={source.title}
      meta={[source.kind === 'OFFICIAL_WEB' ? '学校官网' : source.kind === 'WEATHER' ? '天气数据' : '公开网页',
        source.published_on, source.excerpt && (source.excerpt.length > 140 ? source.excerpt.slice(0, 140) + '…' : source.excerpt)]
        .filter(Boolean).join(' · ')}
      onPress={() => { void openLink(source.url, source.kind === 'OFFICIAL_WEB'); }} testID="assistant-public-source" />)}
    {data.warnings.filter(warning => warning.code !== 'MODEL_DISABLED' && warning.code !== 'ACTIVITY_PAGE_LIMIT')
      .map((warning, index) => <Text style={styles.subtitle} key={`${warning.code}-${index}`}>{warning.message}</Text>)}
    {data.activity_queries.length > 0 && <View>
      <Text accessibilityRole="button" accessibilityState={{ expanded: showCoverage }}
        onPress={() => setShowCoverage(value => !value)} style={styles.subtitle}>
        {showCoverage ? '收起查询范围' : '查看查询范围'}{data.activity_queries.some(query => query.nextPage) ? ' · 还有未查页面' : ''}
      </Text>
      {showCoverage && data.activity_queries.map((query, index) => <Text key={index} style={styles.subtitle}>
        平台报告 {query.sourceTotal} 项 · 本次扫描 {query.scannedCount ?? '未知'} 项 · 业务筛选后 {query.totalCount} 项 · 资格已核实 {query.eligibleCount + query.excludedCount} 项
      </Text>)}
    </View>}
    {data.activity_queries.length > 0 && cards.some(card => card.kind === 'ACTIVITY')
      && <Text style={s.results}>二课活动</Text>}
    {shownCards.map(card => card.kind === 'ACTIVITY'
      ? <RecommendedActivityCard key={`${card.kind}-${card.id}`} card={card} open={() => openCampus(card)} />
      : <LinkCard key={`${card.kind}-${card.id}`} title={card.title}
      meta={card.classroom ? classroomPreview(card) : [card.when, card.location, card.summary?.split('\n')[0]?.slice(0, 120)].filter(Boolean).join(' · ')}
      onPress={() => openCampus(card)} testID={`assistant-${card.kind}-${card.id}`} />)}
      {rooms.length > 3 && <Text accessibilityRole="button" accessibilityState={{ expanded: showRooms }}
        style={[styles.subtitle, { minHeight: 48, textAlignVertical: 'center', color: colors.forest }]}
        onPress={() => setShowRooms(value => !value)}>{showRooms ? '收起其余教室' : `查看剩余 ${rooms.length - 3} 间教室`}</Text>}
      {data.course_draft && draftMode === 'preview' && <DraftCard api={api} draft={data.course_draft}
        edit={() => setDraftMode('edit')} cancel={() => setDraftMode('cancelled')} saved={() => setDraftMode('saved')} />}
      {data.course_draft && draftMode === 'edit' && <ManualCourseEditor api={api} initial={data.course_draft.course}
        cancel={() => setDraftMode('cancelled')} done={() => setDraftMode('saved')} />}
      {draftMode === 'saved' && <StatusBadge text="已加入我的课表" />}
      {draftMode === 'cancelled' && <Text style={styles.subtitle}>已取消，未添加课程。</Text>}
  </>;
}

/** Builds a compact classroom preview from verified fields, leaving the grid for detail. */
function classroomPreview(card: CampusCard) {
  const detail = card.classroom;
  if (!detail) return undefined;
  const active = detail.periods.find(slot => slot.unit === detail.current_period);
  const matched = new Set(detail.free_runs.flatMap(run => run.periods));
  const free = detail.periods.filter(slot => slot.status === 'AVAILABLE' && matched.has(slot.unit));
  const preview = free.slice(0, 3).map(slot => `第${slot.unit}节 ${periodTime(slot)}`).join('、');
  return [
    [card.when, detail.building, detail.floor ? (/^-\d+$/.test(detail.floor) ? '地下' + detail.floor.slice(1) + '层'
      : /^\d+$/.test(detail.floor) ? detail.floor + '楼' : detail.floor) : null].filter(Boolean).join(' · '),
    [active?.status === 'AVAILABLE' && detail.is_occupied_now === false ? `第${active.unit}节 ${periodTime(active)} 未排课` : null,
      `全天${detail.total_free_periods}节未排课`].filter(Boolean).join(' · '),
    preview ? preview + (free.length > 3 ? ' 等' : '') : '',
  ].filter(Boolean).join('\n');
}

const s = StyleSheet.create({
  headerBar: {
    flexDirection: 'row', alignItems: 'center', gap: 11,
    paddingHorizontal: 20, paddingTop: 10, paddingBottom: 10,
    borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.line,
  },
  companionBadge: {
    width: 44, height: 44, borderRadius: 22,
    backgroundColor: colors.white, borderWidth: 1, borderColor: colors.line,
    alignItems: 'center', justifyContent: 'center',
  },
  headerCopy: { flex: 1, minWidth: 0, gap: 2 },
  headerTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  headerTitle: { fontSize: 16.5, lineHeight: 22, fontWeight: '800', color: colors.ink, letterSpacing: -0.2, flexShrink: 1 },
  switchBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 4,
    minHeight: 42, minWidth: 42, justifyContent: 'center', borderRadius: 21,
    backgroundColor: colors.white, borderWidth: 1, borderColor: colors.line,
  },
  statusDot: { width: 7, height: 7, borderRadius: 3.5, backgroundColor: colors.teal },
  statusDotThinking: { backgroundColor: colors.violet },
  statusDotAlert: { backgroundColor: colors.amber },
  headerSub: { fontSize: 12, lineHeight: 16, color: colors.muted },
  history: { flex: 1 },
  scrollContent: { paddingHorizontal: 20, paddingTop: 14, paddingBottom: 18, gap: 12 },
  stageCard: {
    backgroundColor: colors.white, borderWidth: 1, borderColor: colors.line,
    borderRadius: 22, padding: 16, gap: 13,
    boxShadow: '0 3px 14px rgba(24,24,27,0.035)',
  },
  stageTop: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  speechBubble: {
    flex: 1, backgroundColor: colors.paper, borderRadius: 16, paddingHorizontal: 13, paddingVertical: 11,
    borderWidth: 1, borderColor: colors.line, gap: 5,
  },
  speechTopRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 },
  speechTag: { fontSize: 11, fontWeight: '700', letterSpacing: 0.2 },
  changeInline: { fontSize: 11, fontWeight: '600', color: colors.muted },
  speechText: { fontSize: 13, lineHeight: 19, color: colors.inkSoft },
  stageDivider: { height: StyleSheet.hairlineWidth, backgroundColor: colors.line },
  stageHeadingRow: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' },
  stageHint: { fontSize: 11.5, color: colors.muted, fontWeight: '500' },
  promptList: { gap: 8 },
  prompt: {
    minHeight: 48, paddingHorizontal: 13, paddingVertical: 10, gap: 10,
    flexDirection: 'row', alignItems: 'center',
    borderRadius: 15, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.white,
    boxShadow: '0 1px 4px rgba(24,24,27,0.02)',
  },
  promptIcon: {
    width: 30, height: 30, borderRadius: 9, backgroundColor: colors.soft,
    alignItems: 'center', justifyContent: 'center',
  },
  promptBody: { flex: 1 },
  promptText: { color: colors.ink, fontSize: 13.5, lineHeight: 19, fontWeight: '600' },
  promptTag: {
    fontSize: 11, color: colors.muted, backgroundColor: colors.stone,
    paddingHorizontal: 7, paddingVertical: 2, borderRadius: 6, fontWeight: '600',
  },
  attachment: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    marginHorizontal: 20, marginBottom: 6, padding: 8,
    backgroundColor: colors.white, borderRadius: 16, borderWidth: 1, borderColor: colors.line,
  },
  previewThumb: { width: 48, height: 48, borderRadius: 10 },
  attachmentLabel: { flex: 1, fontSize: 12.5, color: colors.muted },
  thumbnail: { width: 92, height: 92, borderRadius: 10, marginBottom: 6 },
  jump: { alignSelf: 'center', flexDirection: 'row', gap: 6, alignItems: 'center', paddingHorizontal: 16, minHeight: 42,
    borderRadius: 22, backgroundColor: colors.white, borderWidth: 1, borderColor: colors.line, marginVertical: 4 },
  jumpLabel: { color: colors.forest, fontSize: 13, fontWeight: '600' },
  composerOuter: { paddingHorizontal: 16, paddingTop: 4, paddingBottom: 6 },
  composer: {
    flexDirection: 'row', alignItems: 'flex-end', gap: 8,
    paddingHorizontal: 6, paddingVertical: 6,
    borderRadius: 26, borderWidth: 1, borderColor: colors.line,
    backgroundColor: colors.white,
    boxShadow: '0 4px 16px rgba(24,24,27,0.05)',
  },
  composerFocused: {
    borderColor: colors.forest,
    boxShadow: '0 4px 18px rgba(43,92,230,0.10)',
  },
  input: {
    flex: 1, paddingHorizontal: 8, paddingVertical: 9,
    minHeight: 44, maxHeight: 120, fontSize: 16, color: colors.ink,
  },
  turn: { gap: 10 },
  noticeGroup: { gap: 6 },
  question: {
    alignSelf: 'flex-end', borderBottomRightRadius: 6, borderRadius: 20,
    maxWidth: '86%', paddingHorizontal: 14, paddingVertical: 10,
    backgroundColor: colors.ink,
    boxShadow: '0 2px 8px rgba(24,24,27,0.10)',
  },
  questionText: { fontSize: 14.5, lineHeight: 22, color: colors.white },
  answer: {
    padding: 16, backgroundColor: colors.white, borderRadius: 20,
    borderWidth: 1, borderColor: colors.line, gap: 10,
    boxShadow: '0 2px 10px rgba(24,24,27,0.03)',
  },
  answerHeader: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  answerAuthor: { fontSize: 12.5, fontWeight: '700', color: colors.muted, flex: 1 },
  answerBadges: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  answerWarm: { backgroundColor: colors.warm, borderColor: colors.warmLine },
  choices: { gap: 6, marginHorizontal: 16, paddingVertical: 5 },
  choice: {
    minHeight: 44, borderWidth: 1, borderColor: colors.line, borderRadius: 13,
    paddingHorizontal: 13, paddingVertical: 8, backgroundColor: colors.white,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8,
  },
  editChoice: { backgroundColor: colors.soft, borderColor: colors.soft },
  choiceLabel: { flex: 1, fontSize: 14, fontWeight: '600', color: colors.ink, lineHeight: 20 },
  inline: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  coverage: { fontWeight: '700', fontSize: 12, color: colors.warn },
  noticeDetails: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', paddingHorizontal: 6 },
  noticeLink: { color: colors.forest, fontSize: 12.5, lineHeight: 22, fontWeight: '700' },
  results: { color: colors.muted, fontWeight: '700', marginTop: 4, fontSize: 12, letterSpacing: 0.3 },
});
