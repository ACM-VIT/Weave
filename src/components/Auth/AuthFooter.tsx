import { Text, TouchableOpacity, View } from "react-native";

interface AuthFooterProps {
  prompt: string;
  linkLabel: string;
  onPress: () => void;
}

export default function AuthFooter({
  prompt,
  linkLabel,
  onPress,
}: AuthFooterProps) {
  return (
    <View className="flex-row flex-wrap items-center justify-center gap-1 mt-3">
      <Text className="font-nata text-[rgba(235,235,245,0.6)] text-[15px]">
        {prompt}
      </Text>

      <TouchableOpacity accessibilityRole="link" className="min-h-[48px] min-w-[48px] px-1 justify-center items-center" onPress={onPress} activeOpacity={0.7}>
        <Text className="font-nataSemiBold text-[#63E08A] text-[15px]">
          {linkLabel}
        </Text>
      </TouchableOpacity>
    </View>
  );
}
