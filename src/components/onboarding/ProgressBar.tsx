import { Pressable, Text, View } from 'react-native';

type ProgressBarProps = {
  step: 1 | 2;
  onBack?: () => void;
  disabled?: boolean;
};

export default function ProgressBar({ step, onBack, disabled }: ProgressBarProps) {
  const label = `Step ${step} of 2`;
  return <View style={{ gap: 6, marginBottom: 20 }}>
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' }}>
      <Text style={{ color: '#63E08A', fontFamily: 'NataSans-SemiBold', fontSize: 14 }}>{label}</Text>
      {onBack && <Pressable accessibilityRole="button" accessibilityState={{ disabled }} disabled={disabled}
        onPress={onBack} style={{ minHeight: 48, justifyContent: 'center', opacity: disabled ? 0.5 : 1 }}>
        <Text style={{ color: '#F0F0F4', fontFamily: 'NataSans-Medium', fontSize: 14 }}>Back to profile</Text>
      </Pressable>}
    </View>
    <View style={{ flexDirection: 'row', gap: 6 }}>
      {[1, 2].map(index => <View key={index} style={{ height: 4, flex: 1, borderRadius: 2,
        backgroundColor: index <= step ? '#63E08A' : '#303032' }} />)}
    </View>
  </View>;
}
