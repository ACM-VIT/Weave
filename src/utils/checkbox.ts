import type { KeyboardEvent } from 'react';

/** RN Web Pressable handles Enter for checkboxes, but only buttons get Space. */
export function checkboxProps(platform: string, checked: boolean, disabled: boolean, onPress: () => void, busy?: boolean) {
  return {
    accessibilityRole: 'checkbox' as const,
    accessibilityState: { checked, disabled, busy },
    'aria-checked': checked,
    disabled,
    onPress,
    ...(platform === 'web' ? {
      onKeyDown(event: KeyboardEvent) {
        if (event.key !== ' ') return;
        event.preventDefault();
        if (!event.repeat && !disabled) onPress();
      },
    } : {}),
  };
}
