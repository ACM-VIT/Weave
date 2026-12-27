import { Platform } from 'react-native';
import { DarkTheme, Stack, ThemeProvider } from 'expo-router';
import { APP_THEME, REFERENCE_THEME } from '@/constants/theme';

const theme = {
  ...DarkTheme,
  colors: { ...DarkTheme.colors, background: REFERENCE_THEME.background, primary: APP_THEME.primary },
};

export function AppNavigationStack() {
  return <ThemeProvider value={theme}>
    <Stack screenOptions={({ route }) => ({
      headerShown: false,
      // Keep the covered web list measured instead of collapsing it with display:none.
      ...(Platform.OS === 'web' && route.name === 'repository/[repoId]' ? {
        presentation: 'transparentModal',
        contentStyle: { backgroundColor: REFERENCE_THEME.background },
      } : {}),
    })} />
  </ThemeProvider>;
}
