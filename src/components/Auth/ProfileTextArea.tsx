import { View, Text, TextInput, TextInputProps } from "react-native";

interface Props extends TextInputProps {
  value?: string;
  onChangeText?: (text: string) => void;
}

export default function ProfileTextArea({ value, onChangeText, ...rest }: Props) {
  return (
    <View>
      <Text
        className="text-white text-[15px] mb-2 font-nata"
      >
        Bio (optional)
      </Text>

      <TextInput
        accessibilityLabel="Bio (optional)"
        multiline
        numberOfLines={2}
        textAlignVertical="top"
        placeholder="Tell us about yourself!"
        placeholderTextColor="#A6A6AE"
        value={value}
        onChangeText={onChangeText}
        maxLength={2000}
        className="bg-[#171719]
 border border-[#585860]
 rounded-xl
 min-h-[78px] pb-3
 px-4
 pt-4
 text-white
 text-[16px]
 font-nata"
        {...rest}
      />
      <Text className="mt-1 text-right text-[12px] text-[#A6A6AE] font-nata">
        {value?.length ?? 0} / 2000 characters
      </Text>
    </View>
  );
}
