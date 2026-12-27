import React, { useRef } from 'react';
import { Search, X } from 'lucide-react-native';
import { Platform, Pressable, TextInput, View } from 'react-native';

interface SearchBarProps {
  value: string;
  onChangeText: (text: string) => void;
  placeholder?: string;
  onCompositionChange?: (composing: boolean) => void;
}

export default function SearchBar({
  value,
  onChangeText,
  placeholder = 'Search repos, people, Lists',
  onCompositionChange,
}: SearchBarProps): React.JSX.Element {
  const input = useRef<TextInput>(null);
  return (
    <View style={{ paddingTop: 14, paddingHorizontal: 20 }}>
      <View
        nativeID="explore-search"
        style={{
          minHeight: 48,
          borderRadius: 12,
          backgroundColor: 'rgba(118, 118, 128, 0.18)',
          paddingHorizontal: 12,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 8,
        }}
      >
        <Search size={18} color="#B3B3BC" />
        <TextInput
          ref={input}
          accessibilityLabel="Search repositories, people and Lists"
          maxLength={512}
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="search"
          {...(Platform.OS === 'web' ? {
            onCompositionStart: () => onCompositionChange?.(true),
            onCompositionEnd: () => onCompositionChange?.(false),
          } : {})}
          value={value}
          onChangeText={onChangeText}
          placeholder={placeholder}
          placeholderTextColor="#A6A6AE"
          style={{
            flex: 1, minWidth: 0,
            color: '#FFFFFF',
            fontFamily: 'NataSans-Regular', fontSize: 15,
            minHeight: 48,
            padding: 0,
            borderWidth: 0,
          }}
        />
        {value ? <Pressable accessibilityRole="button" accessibilityLabel="Clear search" onPress={() => { onCompositionChange?.(false); onChangeText(''); input.current?.focus(); }} style={{ minWidth: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center' }}>
          <X color="#D6D6DE" size={20} />
        </Pressable> : null}
      </View>
    </View>
  );
}
