import { useState, type ReactNode } from "react";
import {
  Pressable,
  StyleSheet,
  type Insets,
  type PressableProps,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import Animated from "react-native-reanimated";

type Props = Omit<PressableProps, "style"> & {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  contentStyle?: StyleProp<ViewStyle>;
  scaleTo?: number;
  hitSlop?: number | Insets;
};

/**
 * Tactile press feedback using a Reanimated CSS transition (no shared value needed).
 * Feedback fires on press-in, commits on press-out.
 */
export function PressableScale({
  children,
  style,
  contentStyle,
  scaleTo = 0.96,
  hitSlop = 6,
  onPressIn,
  onPressOut,
  ...rest
}: Props) {
  const [pressed, setPressed] = useState(false);

  return (
    <Pressable
      hitSlop={hitSlop}
      pressRetentionOffset={16}
      onPressIn={(e) => {
        setPressed(true);
        onPressIn?.(e);
      }}
      onPressOut={(e) => {
        setPressed(false);
        onPressOut?.(e);
      }}
      style={style}
      {...rest}
    >
      <Animated.View
        style={[
          styles.inner,
          contentStyle,
          pressed && { transform: [{ scale: scaleTo }] },
        ]}
      >
        {children}
      </Animated.View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  inner: {
    transform: [{ scale: 1 }],
    transitionProperty: "transform",
    transitionDuration: "120ms",
    transitionTimingFunction: "cubic-bezier(0.23, 1, 0.32, 1)",
  },
});
