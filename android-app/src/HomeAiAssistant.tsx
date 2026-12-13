import { useEffect, useState } from 'react';
import { Animated, Easing, StyleSheet, Text, View } from 'react-native';
import { AiCharacter } from './AiCharacter';
import { MotionPressable, useMotionDisabled } from './motion';
import { usePersona } from './personas';
import { colors } from './ui';

export type AssistantState = 'EXPANDED' | 'DOCKED' | 'HIDDEN';

/** Floating light-office AI companion capsule on Home: tap opens chat, long-press opens the persona switcher. */
export function HomeAiAssistant({ state, open, hint }: {
  state: AssistantState;
  open: () => void;
  hint?: string;
}) {
  const { persona, openPicker } = usePersona();
  const offset = useState(() => new Animated.Value(0))[0];
  const reduceMotion = useMotionDisabled();

  useEffect(() => {
    const target = state === 'DOCKED' ? 6 : 0;
    if (reduceMotion || state === 'HIDDEN') { offset.setValue(target); return; }
    const transition = Animated.timing(offset, {
      toValue: target,
      duration: state === 'DOCKED' ? 180 : 250,
      easing: Easing.out(Easing.cubic),
      isInteraction: false,
      useNativeDriver: true,
    });
    transition.start();
    return () => transition.stop();
  }, [state, offset, reduceMotion]);

  if (state === 'HIDDEN') return null;
  const docked = state === 'DOCKED';

  return (
    <View pointerEvents="box-none" style={s.anchor}>
      <Animated.View style={{ transform: [{ translateX: offset }] }}>
        <MotionPressable
          accessibilityRole="button"
          accessibilityLabel={`打开 ${persona.headerTitle}（长按切换形象）`}
          hitSlop={{ left: 3, top: 3, bottom: 3, right: 3 }}
          onPress={open}
          onLongPress={openPicker}
          delayLongPress={380}
          testID={docked ? 'home-ask-docked' : 'home-ask'}
          style={[s.capsule, docked && s.capsuleDocked]}
          scaleTo={0.95}
        >
          {!docked && (
            <View style={s.copy}>
              <View style={s.liveRow}>
                <View style={[s.liveDot, { backgroundColor: persona.accent }]} />
                <Text style={s.title} numberOfLines={1}>{persona.homeCallout}</Text>
              </View>
              <Text style={s.sub} numberOfLines={1}>{hint || persona.badge}</Text>
            </View>
          )}
          <View style={[s.avatarWell, { backgroundColor: persona.wash }]}>
            <AiCharacter size={docked ? 46 : 48} mood="idle" halo={false} />
          </View>
        </MotionPressable>
      </Animated.View>
    </View>
  );
}

const s = StyleSheet.create({
  anchor: {
    position: 'absolute',
    right: 16,
    bottom: 12,
    alignItems: 'flex-end',
  },
  capsule: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    minHeight: 58,
    paddingLeft: 14,
    paddingRight: 6,
    paddingVertical: 5,
    borderRadius: 29,
    backgroundColor: 'rgba(255,255,255,0.96)',
    borderWidth: 1,
    borderColor: colors.line,
    boxShadow: '0 6px 20px rgba(24,24,27,0.09)',
  },
  capsuleDocked: {
    minWidth: 52, minHeight: 52, paddingVertical: 2,
    paddingLeft: 2,
    paddingRight: 2,
    justifyContent: 'center',
  },
  copy: {
    gap: 1,
    maxWidth: 98,
  },
  liveRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  liveDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: colors.teal,
  },
  title: {
    fontSize: 13.5,
    lineHeight: 18,
    fontWeight: '800',
    color: colors.ink,
  },
  sub: {
    fontSize: 11,
    lineHeight: 14,
    color: colors.muted,
    fontWeight: '500',
  },
  avatarWell: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: colors.soft,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
});
