import { Modal, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AiCharacter } from './AiCharacter';
import { CompanionStage, companionActions } from './CompanionStage';
import { MotionPressable } from './motion';
import { PERSONAS, usePersona } from './personas';
import { Button, colors, Icon, IconButton, styles } from './ui';

/** Full-screen light-office AI Companion Gallery allowing instant preview and switching across all 6 personas. */
export function PersonaPickerModal() {
  const { persona, personaId, pickerVisible, selectPersona, closePicker } = usePersona();

  return (
    <Modal visible={pickerVisible} onRequestClose={closePicker} animationType="slide" presentationStyle="pageSheet">
      <SafeAreaView style={styles.root} testID="persona-picker-modal">
        <View style={s.header}>
          <View style={s.headerCopy}>
            <Text accessibilityRole="header" style={s.title}>选择你的 AI 学伴</Text>
            <Text style={s.subtitle}>切换后将在首页浮窗、聊天工作台与个人页同步生效</Text>
          </View>
          <IconButton label="关闭形象选择" name="close" onPress={closePicker} testID="persona-picker-close" />
        </View>

        <ScrollView contentContainerStyle={s.content} showsVerticalScrollIndicator={false}>
          {/* Live Selected Stage Preview */}
          <View style={[s.previewCard, { borderColor: persona.accent + '33' }]}>
            {pickerVisible && (companionActions[persona.id]
              ? <CompanionStage key={persona.id} persona={persona} size={190} />
              : <AiCharacter size={98} mood="happy" personaOverride={persona} />)}
            <View style={s.previewInfo}>
              <View style={s.previewTitleRow}>
                <Text style={s.previewName}>{persona.name}</Text>
                <View style={[s.tagPill, { backgroundColor: persona.wash }]}>
                  <Text style={[s.tagText, { color: persona.accent }]}>{persona.badge}</Text>
                </View>
              </View>
              <Text style={s.previewSub}>{persona.subtitle}</Text>
              {companionActions[persona.id] && <Text style={s.previewSub}>拖动看视差 · 轻点{companionActions[persona.id]}</Text>}
              <View style={s.quoteBox}>
                <Text style={s.quoteText} numberOfLines={2}>“{persona.tips[0]}”</Text>
              </View>
            </View>
          </View>

          {/* 2-Column Persona Roster Grid */}
          <View style={s.grid}>
            {PERSONAS.map(item => {
              const selected = item.id === personaId;
              return (
                <MotionPressable
                  key={item.id}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: selected }}
                  testID={`persona-option-${item.id}`}
                  onPress={() => selectPersona(item.id)}
                  scaleTo={0.96}
                  style={[
                    s.card,
                    selected && { borderColor: item.accent, borderWidth: 1.8, backgroundColor: '#FFFFFF' },
                  ]}
                >
                  <View style={s.cardTop}>
                    <View style={[s.smallBadge, { backgroundColor: item.wash }]}>
                      <Text style={[s.smallBadgeText, { color: item.accent }]} numberOfLines={1}>{item.badge}</Text>
                    </View>
                    {selected ? (
                      <Icon name="checkmark-circle" size={18} color={item.accent} />
                    ) : (
                      <View style={s.radioEmpty} />
                    )}
                  </View>

                  <View style={s.avatarStage}>
                    <AiCharacter size={82} mood={selected ? 'happy' : 'idle'} personaOverride={item} />
                  </View>

                  <Text style={s.cardName}>{item.name}</Text>
                  <Text style={s.cardSub} numberOfLines={1}>{item.subtitle}</Text>
                </MotionPressable>
              );
            })}
          </View>
        </ScrollView>

        <View style={s.footer}>
          <Button title={`使用「${persona.name}」作为我的学伴`} icon="checkmark" onPress={closePicker} testID="persona-confirm" />
        </View>
      </SafeAreaView>
    </Modal>
  );
}

const s = StyleSheet.create({
  header: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 20, paddingTop: 14, paddingBottom: 10, gap: 12,
  },
  headerCopy: { flex: 1, gap: 2 },
  title: { fontSize: 22, lineHeight: 28, fontWeight: '800', color: colors.ink, letterSpacing: -0.3 },
  subtitle: { fontSize: 12.5, lineHeight: 18, color: colors.muted },
  content: { paddingHorizontal: 18, paddingTop: 6, paddingBottom: 24, gap: 16 },
  previewCard: {
    alignItems: 'center', gap: 8,
    backgroundColor: colors.white, borderRadius: 22, borderWidth: 1.2, borderColor: colors.line,
    padding: 15,
    boxShadow: '0 4px 16px rgba(24,24,27,0.04)',
  },
  previewInfo: { alignSelf: 'stretch', gap: 4 },
  previewTitleRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 7 },
  previewName: { fontSize: 18, lineHeight: 23, fontWeight: '800', color: colors.ink },
  previewSub: { fontSize: 12, color: colors.muted, fontWeight: '500' },
  tagPill: { paddingHorizontal: 9, paddingVertical: 3, borderRadius: 11 },
  tagText: { fontSize: 11, fontWeight: '700' },
  quoteBox: {
    marginTop: 3, backgroundColor: colors.paper, borderRadius: 12,
    paddingHorizontal: 10, paddingVertical: 7, borderWidth: 1, borderColor: colors.line,
  },
  quoteText: { fontSize: 12, lineHeight: 17, color: colors.inkSoft },
  grid: {
    flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 12,
  },
  card: {
    width: '48.2%',
    backgroundColor: colors.white,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: colors.line,
    paddingHorizontal: 12,
    paddingTop: 11,
    paddingBottom: 13,
    alignItems: 'center',
    gap: 4,
    boxShadow: '0 2px 8px rgba(24,24,27,0.025)',
  },
  cardTop: {
    width: '100%', flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 4,
  },
  smallBadge: { paddingHorizontal: 8, paddingVertical: 2.5, borderRadius: 10, maxWidth: '82%' },
  smallBadgeText: { fontSize: 10.5, fontWeight: '700' },
  radioEmpty: {
    width: 16, height: 16, borderRadius: 8, borderWidth: 1.4, borderColor: colors.lineStrong,
  },
  avatarStage: { paddingVertical: 4, alignItems: 'center', justifyContent: 'center' },
  cardName: { fontSize: 15, lineHeight: 20, fontWeight: '800', color: colors.ink, marginTop: 2 },
  cardSub: { fontSize: 11.5, lineHeight: 16, color: colors.muted, textAlign: 'center' },
  footer: {
    paddingHorizontal: 20, paddingVertical: 12,
    borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.line, backgroundColor: colors.paper,
  },
});
