import * as Haptics from 'expo-haptics';
import { useEffect, useState, type ReactNode } from 'react';
import { Platform, Pressable, Text, type PressableProps, type TextStyle, type StyleProp, type ViewStyle } from 'react-native';
import Animated, {
  Easing, FadeIn, FadeInLeft, FadeInRight, FadeInUp, FadeOut, LinearTransition, ReduceMotion,
  useAnimatedReaction, useAnimatedStyle, useReducedMotion, useSharedValue, withSpring, withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

export const motionTiming = {
  press: { duration: 180, easing: Easing.out(Easing.cubic), reduceMotion: ReduceMotion.System },
  content: { duration: 220, easing: Easing.out(Easing.cubic), reduceMotion: ReduceMotion.System },
  values: { duration: 300, easing: Easing.out(Easing.cubic), reduceMotion: ReduceMotion.System },
};
const releaseSpring = { damping: 26, stiffness: 390, mass: 0.7, overshootClamping: true, reduceMotion: ReduceMotion.System };
export const sectionLayout = LinearTransition.duration(motionTiming.content.duration).easing(motionTiming.content.easing).reduceMotion(ReduceMotion.System);
export const contentIn = FadeIn.duration(motionTiming.content.duration).easing(motionTiming.content.easing).reduceMotion(ReduceMotion.System);
export const contentOut = FadeOut.duration(motionTiming.press.duration).reduceMotion(ReduceMotion.System);
export const screenEntrance = {
  fade: contentIn,
  forward: FadeInRight.withInitialValues({ opacity: 0.5, transform: [{ translateX: 24 }] }).duration(250).easing(motionTiming.content.easing).reduceMotion(ReduceMotion.System),
  back: FadeInLeft.withInitialValues({ opacity: 0.5, transform: [{ translateX: -24 }] }).duration(250).easing(motionTiming.content.easing).reduceMotion(ReduceMotion.System),
  dismiss: FadeInUp.withInitialValues({ opacity: 0.6, transform: [{ translateY: -14 }] }).duration(230).easing(motionTiming.content.easing).reduceMotion(ReduceMotion.System),
  scan: FadeInUp.withInitialValues({ opacity: 0.5, transform: [{ translateY: 42 }] }).duration(270).easing(motionTiming.content.easing).reduceMotion(ReduceMotion.System),
};
export type Direction = keyof typeof screenEntrance;

export function feedback(kind: 'select' | 'capture' | 'success') {
  if (Platform.OS === 'web') return;
  const operation = kind === 'select' ? Haptics.selectionAsync()
    : kind === 'capture' ? Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)
    : Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
  void operation.catch(() => {});
}

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);
export function MotionPressable({ style, onPressIn, onPressOut, ...props }: Omit<PressableProps, 'style'> & { style?: StyleProp<ViewStyle> }) {
  const scale = useSharedValue(1);
  const reduced = useReducedMotion();
  const animated = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));
  return <AnimatedPressable {...props} style={[style, animated]}
    onPressIn={(event) => {
      if (!reduced) scale.value = withTiming(0.98, motionTiming.press);
      onPressIn?.(event);
    }}
    onPressOut={(event) => {
      scale.value = withSpring(1, releaseSpring);
      onPressOut?.(event);
    }} />;
}

export function Reveal({ children }: { children: ReactNode }) {
  return <Animated.View entering={contentIn} exiting={contentOut}>{children}</Animated.View>;
}

export function AnimatedAmount({ amount, format, style }: {
  amount: number; format: (value: number) => string; style: StyleProp<TextStyle>;
}) {
  const value = useSharedValue(amount);
  const [displayed, setDisplayed] = useState(amount);
  const reduced = useReducedMotion();
  useEffect(() => {
    if (!reduced) value.value = withTiming(amount, motionTiming.values);
  }, [amount, reduced, value]);
  useAnimatedReaction(
    () => value.value,
    (next, previous) => {
      if (next !== previous && previous !== null) scheduleOnRN(setDisplayed, next);
    },
  );
  return <Text style={style} accessibilityLabel={format(amount)}>{format(reduced ? amount : displayed)}</Text>;
}
