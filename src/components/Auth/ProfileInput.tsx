import { Text, View, type TextInputProps } from "react-native";
import LoginInput from "./LoginInput";

interface ProfileInputProps extends TextInputProps {
  title: string;
  placeholder: string;
}

export default function ProfileInput({
  title,
  placeholder,
  ...rest
}: ProfileInputProps) {
  return (
    <View>
      <Text className="text-white text-[15px] mb-2 font-nata">{title}</Text>
      <LoginInput
        accessibilityLabel={title}
        autoCapitalize={title === "Username" ? "none" : "words"}
        autoCorrect={title !== "Username"}
        placeholder={placeholder}
        {...rest}
      />
    </View>
  );
}
