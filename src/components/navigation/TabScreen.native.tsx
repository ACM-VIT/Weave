import { useCallback, useState, type PropsWithChildren } from 'react';
import { useFocusEffect } from 'expo-router';
import { SafeAreaView } from 'react-native-screens/experimental';

export function TabScreen({ children }: PropsWithChildren) {
  const [activated, setActivated] = useState(false);
  useFocusEffect(useCallback(() => { setActivated(true); }, []));

  // Native tabs mount every route eagerly. Defer screen work until its first
  // visit, then retain it so switching tabs preserves queries and scroll state.
  return (
    <SafeAreaView collapsable={false} edges={{ bottom: true }} style={{ flex: 1, minHeight: 0 }}>
      {activated ? children : null}
    </SafeAreaView>
  );
}
