import { useRouter } from 'expo-router';
import { Pressable, Text, View } from 'react-native';

export default function TermsFooter({ agreement = false }: { agreement?: boolean }) {
  const router = useRouter();
  return (
    <View className="items-center mt-2">
      {agreement ? <Text className="text-[#B8B8C0] text-[13px] text-center font-nata">
        By signing up, you agree to our
      </Text> : null}
      <View className="flex-row items-center justify-center flex-wrap">
        <Pressable accessibilityRole="link" onPress={() => router.push('/terms')}
          className="min-h-[48px] justify-center px-3">
          <Text className="text-[#B8B8C0] underline text-[13px] font-nata">Terms of Service</Text>
        </Pressable>
        <Pressable accessibilityRole="link" onPress={() => router.push('/privacy')}
          className="min-h-[48px] justify-center px-3">
          <Text className="text-[#B8B8C0] underline text-[13px] font-nata">Privacy Policy</Text>
        </Pressable>
      </View>
    </View>
  );
}
