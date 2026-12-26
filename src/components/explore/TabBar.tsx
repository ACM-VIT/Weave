import { Pressable, Text, View } from 'react-native';
import type { TabName } from '@/types';

type Tab<T> = { id: T; label: string; shortLabel?: string };
const browseTabs: Tab<TabName>[] = [
  { id: 'Latest', label: 'Latest' },
  { id: 'Trending', label: 'Trending' },
];

type TabsProps<T extends string> = {
  tabs: Tab<T>[];
  value: T;
  onChange: (id: T) => void;
  onIntent?: (id: T) => void;
};

export function ExploreTabs<T extends string>({ tabs, value, onChange, onIntent }: TabsProps<T>) {
  return <View style={{ paddingHorizontal: 20, paddingTop: 12 }}>
    <View accessibilityRole="tablist" style={{ flexDirection: 'row', gap: 4, padding: 3, borderRadius: 13, backgroundColor: '#171719' }}>
      {tabs.map(tab => {
        const selected = value === tab.id;
        return <Pressable cssInterop={false} key={tab.id} accessibilityRole="tab" accessibilityLabel={tab.label}
          accessibilityState={{ selected }} aria-selected={selected}
          onPressIn={() => { if (!selected) onIntent?.(tab.id); }} onPress={() => onChange(tab.id)}
          style={({ pressed }) => ({
            flex: 1, minWidth: 0, minHeight: 48, paddingVertical: 6, paddingHorizontal: 2, borderRadius: 10,
            alignItems: 'center', justifyContent: 'center',
            backgroundColor: selected ? '#2C392F' : pressed ? '#252527' : 'transparent',
          })}>
          <Text style={{ textAlign: 'center', fontFamily: selected ? 'NataSans-Bold' : 'NataSans-Medium',
            color: selected ? '#97F0AE' : '#C2C2CA', fontSize: 13 }}>
            {tab.shortLabel ?? tab.label}
          </Text>
        </Pressable>;
      })}
    </View>
  </View>;
}

type TabBarProps = {
  activeTab: TabName;
  onTabIntent?: (tab: TabName) => void;
  onTabChange: (tab: TabName) => void;
};

export default function TabBar({ activeTab, onTabChange, onTabIntent }: TabBarProps) {
  return <ExploreTabs tabs={browseTabs} value={activeTab} onChange={onTabChange} onIntent={onTabIntent} />;
}
