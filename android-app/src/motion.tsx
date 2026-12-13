import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, AppState, Easing, Pressable, type PressableProps, type StyleProp, type ViewStyle } from 'react-native';
import type { ReactNode } from 'react';
const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

const MotionDisabled = createContext(true);

export function useMotionDisabled() {
  return useContext(MotionDisabled);
}

/** Subscribe once for the whole app, including all retained tabs and their buttons. */
export function MotionProvider({ children }: { children: ReactNode }) {
  const [reduced, setReduced] = useState(true);
  const [foreground, setForeground] = useState(AppState.currentState === 'active');
  useEffect(() => {
    let alive = true;
    let changed = false;
    /** Apply OS changes. @param value Current reduce-motion preference. */
    function update(value: boolean) { changed = true; setReduced(value); }
    const preference = AccessibilityInfo.addEventListener('reduceMotionChanged', update);
    const lifecycle = AppState.addEventListener('change', state => setForeground(state === 'active'));
    void AccessibilityInfo.isReduceMotionEnabled().then(value => { if (alive && !changed) setReduced(value); }).catch(() => {});
    return () => { alive = false; preference.remove(); lifecycle.remove(); };
  }, []);
  return <MotionDisabled.Provider value={reduced || !foreground}>{children}</MotionDisabled.Provider>;
}

type TouchProps = Omit<PressableProps, 'style'> & { style?: StyleProp<ViewStyle>; scaleTo?: number };
/** Add native spring feedback without changing action timing or layout.
 * @param props Native touch/accessibility props, static styles and optional pressed scale.
 * @returns Animated native press target; disabled controls cannot dispatch actions.
 */
export function MotionPressable({ style, scaleTo = 0.96, disabled, onPressIn, onPressOut, ...props }: TouchProps) {
  const [scale] = useState(() => new Animated.Value(1));
  const muted = useMotionDisabled();
  /** Replace the feedback spring. @param value Target scale. @returns Nothing; updates animation only. */
  function spring(value: number) {
    scale.stopAnimation();
    if (muted || disabled) { scale.setValue(1); return; }
    Animated.spring(scale, { toValue: value, stiffness: 420, damping: 24, mass: 0.7, useNativeDriver: true, isInteraction: false }).start();
  }
  useEffect(() => {
    if (muted || disabled) { scale.stopAnimation(); scale.setValue(1); }
    return () => scale.stopAnimation();
  }, [muted, disabled, scale]);
  return <AnimatedPressable {...props} disabled={disabled} style={[style, disabled && { opacity: 0.46 }, { transform: [{ scale }] }]}
    onPressIn={event => { spring(scaleTo); onPressIn?.(event); }}
    onPressOut={event => { spring(1); onPressOut?.(event); }} />;
}

/** Reveal retained content without remounting its state.
 * @param props Children, layout styles, native test ID, activation flag and stagger delay in milliseconds.
 * @returns Animated container; reduced motion presents content immediately.
 */
export function MotionSurface({ children, style, active = true, delay = 0, testID }: {
  children: ReactNode; style?: StyleProp<ViewStyle>; active?: boolean; delay?: number; testID?: string;
}) {
  const [progress] = useState(() => new Animated.Value(1));
  const revealed = useRef(false);
  const muted = useMotionDisabled();
  useEffect(() => {
    progress.stopAnimation();
    if (!active || revealed.current) return;
    revealed.current = true;
    if (muted) return;
    progress.setValue(0);
    const animation = Animated.timing(progress, { toValue: 1, duration: 160, delay,
      easing: Easing.out(Easing.cubic), useNativeDriver: true, isInteraction: false });
    animation.start();
    return () => { animation.stop(); progress.setValue(1); };
  }, [active, muted, delay, progress]);
  return <Animated.View testID={testID} style={[style, { opacity: progress.interpolate({ inputRange: [0, 1], outputRange: [0.88, 1] }),
    transform: [{ translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [4, 0] }) }] }]}>{children}</Animated.View>;
}
