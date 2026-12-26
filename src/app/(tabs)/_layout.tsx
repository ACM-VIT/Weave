import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { APP_THEME, REFERENCE_THEME } from '@/constants/theme';
import { Tabs } from 'expo-router';
import { Home, Search, User } from 'lucide-react-native';

export default function TabsLayout() {
  const insets = useSafeAreaInsets();
  return (
    <Tabs
      initialRouteName="home"
      backBehavior="initialRoute"
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: APP_THEME.primary,
        tabBarInactiveTintColor: REFERENCE_THEME.textStrong,
        tabBarStyle: {
          backgroundColor: APP_THEME.tabBarBackground,
          borderTopColor: APP_THEME.borderDark,
          borderTopWidth: 0.5,
          height: 64 + Math.max(insets.bottom, 12),
          paddingTop: 6,
          paddingHorizontal: 8,
          paddingBottom: Math.max(insets.bottom, 12),
          elevation: 0,
          boxShadow: 'none',
        },
        tabBarItemStyle: {
          paddingTop: 0,
          paddingBottom: 0,
        },
        tabBarLabelStyle: {
          fontSize: 12,
          lineHeight: 16,
          flexShrink: 0,
          fontWeight: '500',
          marginTop: 4,
        },
      }}
    >
      <Tabs.Screen
        name="home"
        options={{
          title: 'Home',
          tabBarIcon: ({ color }) => <Home color={color} size={24} strokeWidth={1.8} />,
        }}
      />
      <Tabs.Screen
        name="explore"
        options={{
          title: 'Explore',
          tabBarHideOnKeyboard: true,
          tabBarIcon: ({ color }) => <Search color={color} size={24} strokeWidth={1.8} />,
        }}
      />
      <Tabs.Screen
        name="profile"
        options={{
          title: 'Profile',
          tabBarIcon: ({ color }) => <User color={color} size={24} strokeWidth={1.8} />,
        }}
      />
    </Tabs>
  );
}
