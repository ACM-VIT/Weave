import { Text, TouchableOpacity, TouchableOpacityProps } from "react-native";

interface PrimaryButtonProps extends TouchableOpacityProps {
  label: string;
}

export default function PrimaryButton({
  label,
  disabled = false,
  style,
  ...props
}: PrimaryButtonProps) {
  return (
    <TouchableOpacity
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      className="min-h-[52px] py-3 rounded-xl items-center justify-center"
      disabled={disabled}
      style={[
        { backgroundColor: disabled ? "#232325" : "#63E08A" },
        style,
      ]}
      activeOpacity={0.8}
      {...props}
    >
      <Text
        className="font-nataSemiBold text-[16px] tracking-wide"
        style={{ color: disabled ? "#ACACB5" : "#071009" }}
      >
        {label}
      </Text>
    </TouchableOpacity>
  );
}
