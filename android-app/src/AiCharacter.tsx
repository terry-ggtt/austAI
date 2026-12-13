import { useEffect, useState } from 'react';
import { Animated, Easing, Image, StyleSheet, View } from 'react-native';
import Svg, { Circle, G, Path, Rect } from 'react-native-svg';
import { useMotionDisabled } from './motion';
import { usePersona, type Persona } from './personas';
import { colors } from './ui';

export type AiMood = 'idle' | 'happy' | 'thinking' | 'speaking' | 'alert';

/** Renders the selected high-resolution AI companion portrait with a static idle pose and short mood feedback. */
export function AiCharacter({ size = 64, mood = 'idle', halo = true, personaOverride }: {
  size?: number;
  mood?: AiMood;
  halo?: boolean;
  personaOverride?: Persona;
}) {
  const { persona: activePersona } = usePersona();
  const target = personaOverride ?? activePersona;
  const reduceMotion = useMotionDisabled();
  const bob = useState(() => new Animated.Value(0))[0];
  const tilt = useState(() => new Animated.Value(0))[0];
  const scale = useState(() => new Animated.Value(1))[0];

  useEffect(() => {
    bob.stopAnimation();
    tilt.stopAnimation();
    scale.stopAnimation();
    bob.setValue(0);
    tilt.setValue(0);
    scale.setValue(1);
    if (reduceMotion || mood === 'idle' || mood === 'alert') return;

    const rise = Animated.parallel([
      Animated.timing(bob, { toValue: -3, duration: 170, easing: Easing.out(Easing.cubic), useNativeDriver: true, isInteraction: false }),
      Animated.timing(tilt, { toValue: 1, duration: 170, useNativeDriver: true, isInteraction: false }),
      Animated.timing(scale, { toValue: mood === 'happy' ? 1.06 : 1, duration: 170, useNativeDriver: true, isInteraction: false }),
    ]);
    const settle = Animated.parallel([
      Animated.timing(bob, { toValue: 0, duration: 250, useNativeDriver: true, isInteraction: false }),
      Animated.timing(tilt, { toValue: 0, duration: 250, useNativeDriver: true, isInteraction: false }),
      Animated.timing(scale, { toValue: 1, duration: 250, useNativeDriver: true, isInteraction: false }),
    ]);
    const feedback = Animated.sequence([rise, settle]);
    feedback.start();
    return () => feedback.stop();
  }, [bob, tilt, scale, mood, reduceMotion]);

  const auraFill = mood === 'thinking' ? '#F2EFFD'
    : mood === 'happy' ? '#E8F6F1'
    : mood === 'alert' ? '#FEF4E6'
    : target.wash;

  const ringStroke = mood === 'thinking' ? colors.violet
    : mood === 'happy' ? colors.teal
    : mood === 'alert' ? colors.amber
    : target.accent;

  const rotate = tilt.interpolate({
    inputRange: [-1, 1],
    outputRange: target.id === 'luxury' ? ['-3deg', '3deg'] : mood === 'thinking' ? ['-2.5deg', '2.5deg'] : ['-1.4deg', '1.4deg'],
  });

  const imgSize = Math.round(size * (halo ? 0.90 : 0.96));

  return (
    <View style={[s.wrap, { width: size, height: size }]} pointerEvents="none">
      {halo && (
        <Svg width={size} height={size} viewBox="0 0 120 120" style={StyleSheet.absoluteFill}>
          <Circle cx="60" cy="62" r="52" fill={auraFill} />
          <Circle cx="60" cy="62" r="50" fill="none" stroke={ringStroke} strokeWidth="1.4" strokeOpacity="0.24" strokeDasharray="5 4" />
        </Svg>
      )}

      <Animated.View style={[s.artWrap, {
        width: imgSize,
        height: imgSize,
        transform: [{ translateY: bob }, { rotate }, { scale }],
      }]}>
        <Image source={target.source} style={{ width: imgSize, height: imgSize }} resizeMode="contain" fadeDuration={0} />
      </Animated.View>

      {size >= 36 && mood !== 'idle' && (
        <Svg width={size} height={size} viewBox="0 0 120 120" style={StyleSheet.absoluteFill}>
          {mood === 'thinking' && (
            <G>
              <Circle cx="92" cy="27" r="2.6" fill={colors.violet} fillOpacity="0.6" />
              <Circle cx="99" cy="20" r="3.5" fill={colors.violet} fillOpacity="0.82" />
              <Circle cx="107" cy="13" r="4.5" fill={colors.violet} />
            </G>
          )}
          {(mood === 'happy' || mood === 'speaking') && (
            <Path
              d="M 98 15 L 100.5 21.5 L 107 24 L 100.5 26.5 L 98 33 L 95.5 26.5 L 89 24 L 95.5 21.5 Z"
              fill={mood === 'happy' ? colors.teal : target.accent}
            />
          )}
          {mood === 'alert' && (
            <G>
              <Circle cx="100" cy="22" r="8" fill={colors.amber} />
              <Rect x="98.7" y="17" width="2.6" height="6" rx="1.3" fill="#FFFFFF" />
              <Circle cx="100" cy="26" r="1.5" fill="#FFFFFF" />
            </G>
          )}
        </Svg>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { alignItems: 'center', justifyContent: 'center' },
  artWrap: { alignItems: 'center', justifyContent: 'center' },
});
