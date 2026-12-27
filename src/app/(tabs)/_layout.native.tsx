import { APP_THEME, REFERENCE_THEME } from '@/constants/theme';
import { NativeTabs } from 'expo-router/unstable-native-tabs';

export const unstable_settings = { initialRouteName: 'home' };

export default function NativeTabsLayout() {
  return (
    <NativeTabs
      backBehavior="initialRoute"
      backgroundColor={APP_THEME.tabBarBackground}
      tintColor={APP_THEME.primary}
      iconColor={{ default: REFERENCE_THEME.text, selected: APP_THEME.primary }}
      labelStyle={{ default: { color: REFERENCE_THEME.text }, selected: { color: APP_THEME.primary } }}
      indicatorColor={APP_THEME.tabBarIndicator}
      labelVisibilityMode="labeled"
      disableTransparentOnScrollEdge
      minimizeBehavior="never"
    >
      <NativeTabs.Trigger name="home" accessibilityLabel="Home" disableAutomaticContentInsets>
        <NativeTabs.Trigger.Icon sf={{ default: 'house', selected: 'house.fill' }} md="home" />
        <NativeTabs.Trigger.Label>Home</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="explore" accessibilityLabel="Explore" disableAutomaticContentInsets>
        <NativeTabs.Trigger.Icon sf="magnifyingglass" md="search" />
        <NativeTabs.Trigger.Label>Explore</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="profile" accessibilityLabel="Profile" disableAutomaticContentInsets>
        <NativeTabs.Trigger.Icon sf={{ default: 'person', selected: 'person.fill' }} md="person" />
        <NativeTabs.Trigger.Label>Profile</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
    </NativeTabs>
  );
}
