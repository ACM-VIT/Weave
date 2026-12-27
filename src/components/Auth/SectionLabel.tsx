import { Text } from "react-native";

export default function SectionLabel({
  title,
}: {
  title: string;
}) {
  return (
    <Text className="font-nataSemiBold text-white text-[15px] mt-4 mb-2">
      {title}
    </Text>
  );
}