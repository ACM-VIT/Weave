import { Eye, EyeOff } from 'lucide-react-native';
import { forwardRef, useState } from 'react';
import { Pressable, TextInput, type TextInputProps, View } from 'react-native';

type Props = TextInputProps & { placeholder: string };

const LoginInput = forwardRef<TextInput, Props>(function LoginInput({
  placeholder, secureTextEntry, onFocus, onBlur, ...rest
}, ref) {
  const [focused, setFocused] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const Icon = revealed ? EyeOff : Eye;
  return (
    <View className="flex-row items-center min-h-[52px] border rounded-xl bg-[#171719] pl-4"
      style={{ borderColor: focused ? '#63E08A' : '#585860' }}>
      <TextInput
        ref={ref}
        accessibilityLabel={placeholder}
        autoComplete={secureTextEntry ? 'current-password' : undefined}
        placeholder={placeholder}
        placeholderTextColor="#A6A6AE"
        autoCapitalize={secureTextEntry ? 'none' : undefined}
        autoCorrect={secureTextEntry ? false : undefined}
        secureTextEntry={secureTextEntry && !revealed}
        className="flex-1 min-w-0 min-h-[50px] py-3 pr-3 text-white text-[16px] font-nata"
        {...rest}
        onFocus={event => { setFocused(true); onFocus?.(event); }}
        onBlur={event => { setFocused(false); onBlur?.(event); }}
      />
      {secureTextEntry ? (
        <Pressable accessibilityRole="button"
          accessibilityLabel={revealed ? 'Hide password' : 'Show password'}
          onPress={() => setRevealed(value => !value)}
          className="items-center justify-center h-12 w-12">
          <Icon color={revealed ? '#63E08A' : '#C5C5CC'} size={21} />
        </Pressable>
      ) : null}
    </View>
  );
});

export default LoginInput;
