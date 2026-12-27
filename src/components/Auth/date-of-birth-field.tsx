import type { TextInputProps } from 'react-native';
import LoginInput from './LoginInput';

// React Native Web forwards the HTML token verbatim. Native uses the date picker.
const birthday = 'bday' as TextInputProps['autoComplete'];

interface DateOfBirthFieldProps {
  value: string;
  onChange: (value: string) => void;
}

export default function DateOfBirthField({ value, onChange }: DateOfBirthFieldProps) {
  return (
    <LoginInput
      accessibilityLabel="Date of birth, YYYY-MM-DD"
      placeholder="YYYY-MM-DD"
      value={value}
      onChangeText={onChange}
      keyboardType="numbers-and-punctuation"
      maxLength={10}
      autoComplete={birthday}
      autoCapitalize="none"
      autoCorrect={false}
    />
  );
}
