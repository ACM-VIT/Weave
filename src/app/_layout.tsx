import { homeFeedQueryOptions } from '@/services/homeFeedQuery';
import { KeyboardProvider } from 'react-native-keyboard-controller';
import '@/global.css';
import { useEffect, useRef, useState } from 'react';
import { AppState, Platform, Pressable, Text, View } from 'react-native';
import { type Href, usePathname, useRouter, useSegments, useGlobalSearchParams } from 'expo-router';
import Head from 'expo-router/head';
import { useFonts } from 'expo-font';
import * as SplashScreen from 'expo-splash-screen';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query';
import { diagnosticError, diagnosticTransaction } from '../utils/diagnostics';

import { AuthProvider, useAuth } from '../store/AuthContext';
import {
  pendingProtectedRepositoryRoute,
  takeDeletionReview,
  postAuthenticationRoute,
} from '../utils/auth-routing';
import type { RepositoryRouteHref } from '../utils/repository-links';
import { REFERENCE_THEME } from '../constants/theme';
import { AppNavigationStack } from '../components/app-navigation-stack';

// Keep the splash screen visible while we fetch resources
SplashScreen.preventAutoHideAsync();

const sentryDsn = process.env.EXPO_PUBLIC_SENTRY_DSN;
// Importing the native SDK alone starts a cleanup timer during static export.
const Sentry = sentryDsn && !__DEV__ && typeof window !== 'undefined'
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- Install synchronously before rendering, on the client only.
  ? require('@sentry/react-native') as typeof import('@sentry/react-native')
  : null;
Sentry?.init({
  dsn: sentryDsn,
  sendDefaultPii: false,
  beforeBreadcrumb: () => null,
  beforeSend: diagnosticError,
  beforeSendTransaction: diagnosticTransaction,
  tracesSampleRate: 0.1,
});

function RootLayoutNav({ fontsReady }: { fontsReady: boolean }) {
  const { user, isLoading, startupError, retryStartupSession } = useAuth();
  const pathname = usePathname();
  const unlinkParams = useGlobalSearchParams<{ unlink_code?: string; unlink_error?: string; github_reconnect?: string }>();
  const unlinkCallback = pathname.endsWith('/callback') && Boolean(unlinkParams.unlink_code || unlinkParams.unlink_error || unlinkParams.github_reconnect === '1');
  const emailConfirmationCallback = pathname.endsWith('/confirm-email');
  const queryClient = useQueryClient();
  const pendingProtectedRouteRef = useRef<RepositoryRouteHref | null>(null);
  const previousViewerRef = useRef<string | null | undefined>(undefined);
  const segments = useSegments();
  const router = useRouter();
  const inAuthGroup = segments[0] === '(auth)';
  const rootSegment = segments[0] as string | undefined;
  const inPublicRoute = inAuthGroup || rootSegment === 'terms' || rootSegment === 'privacy' || rootSegment === 'delete-account';
  const publicRouteReady = fontsReady && inPublicRoute;
  const isReady = fontsReady && !isLoading && !startupError;
  const [startupComplete, setStartupComplete] = useState(false);
  if (isReady && !startupComplete) setStartupComplete(true);
  const splashHidden = useRef(false);

  useEffect(() => {
    if (isLoading) return;
    const viewer = user?.user_id ?? null;
    if (previousViewerRef.current !== undefined && previousViewerRef.current !== viewer) queryClient.clear();
    previousViewerRef.current = viewer;
  }, [isLoading, queryClient, user?.user_id]);

  useEffect(() => {
    if (!isReady || unlinkCallback || emailConfirmationCallback) return;

    const inOnboardingGroup = segments[0] === 'onboarding';
    const routeRequiresAuthentication = !inAuthGroup && !inPublicRoute;

    if (routeRequiresAuthentication
      && (!user || user.onboarding_completed === false)) {
      const protectedRoute = pendingProtectedRepositoryRoute(pathname);
      if (protectedRoute) pendingProtectedRouteRef.current = protectedRoute;
    }

    if (!user && !inAuthGroup && !inPublicRoute) {
      router.replace('/(auth)/login');
    } else if (user) {
      if (inAuthGroup && takeDeletionReview()) {
        pendingProtectedRouteRef.current = null;
        router.replace('/delete-account');
      } else if (user.onboarding_completed === false && !inOnboardingGroup && (inAuthGroup || !inPublicRoute)) {
        router.replace('/onboarding/create-profile');
      } else if (user.onboarding_completed === true && (inAuthGroup || inOnboardingGroup)) {
        const destination = postAuthenticationRoute(pendingProtectedRouteRef.current);
        pendingProtectedRouteRef.current = null;
        router.replace(destination as Href);
      }
    }
  }, [user, isReady, pathname, segments, router, inAuthGroup, inPublicRoute, unlinkCallback, emailConfirmationCallback]);

  useEffect(() => {
    // A successful request excludes these projects for a week, even without an
    // impression. Only overlap font loading for a confirmed Home landing.
    if (fontsReady || pathname !== '/home' || AppState.currentState !== 'active'
      || isLoading || startupError || !user?.user_id || user.onboarding_completed !== true) return;
    void queryClient.prefetchInfiniteQuery(homeFeedQueryOptions(queryClient, user.user_id));
  }, [fontsReady, pathname, isLoading, startupError, queryClient, user?.user_id, user?.onboarding_completed]);

  useEffect(() => {
    if (!splashHidden.current && fontsReady && (startupComplete || startupError || publicRouteReady)) {
      splashHidden.current = true;
      SplashScreen.hideAsync();
    }
  }, [fontsReady, startupComplete, startupError, publicRouteReady]);

  // Public auth routes must mount to exchange OAuth codes or recover an account
  // even if restoring an unrelated old session stalls or fails. Protected deep
  // links still wait behind the startup gate, including after a public route.
  // Later sign-in/profile transitions must not reset the mounted navigator.
  if (fontsReady && startupError && !startupComplete && !inPublicRoute) {
    return (
      <View style={{ flex: 1, justifyContent: 'center', padding: 24, gap: 16, backgroundColor: REFERENCE_THEME.background }}>
        <Text accessibilityRole="alert" style={{ color: REFERENCE_THEME.text }}>
          {isLoading ? 'Restoring your session…' : startupError}
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Try restoring session again"
          accessibilityState={{ disabled: isLoading, busy: isLoading }}
          disabled={isLoading}
          onPress={() => { if (!isLoading) void retryStartupSession(); }}
          style={{ padding: 16, backgroundColor: REFERENCE_THEME.accent, borderRadius: 9, opacity: isLoading ? 0.65 : 1 }}
        >
          <Text style={{ color: REFERENCE_THEME.background, textAlign: 'center' }}>
            {isLoading ? 'Restoring…' : 'Try again'}
          </Text>
        </Pressable>
      </View>
    );
  }
  if (!isReady && !startupComplete && !publicRouteReady) return null;

  return <AppNavigationStack />;
}

const queryClient = new QueryClient();

function Layout() {
  const [loaded, error] = useFonts({
    'NataSans-Regular': require('../../assets/fonts/NataSans-Regular.ttf'),
    'NataSans-Medium': require('../../assets/fonts/NataSans-Medium.ttf'),
    'NataSans-SemiBold': require('../../assets/fonts/NataSans-SemiBold.ttf'),
    'NataSans-Bold': require('../../assets/fonts/NataSans-Bold.ttf'),
  });

  return (
    <>
      <Head>
        <title>weave</title>
        <meta name="description" content="Discover open-source repositories and connect with developers." />
        <meta name="theme-color" content="#151110" />
        <meta property="og:title" content="weave" />
        <meta property="og:description" content="Discover open-source repositories and connect with developers." />
      </Head>
      <QueryClientProvider client={queryClient}>
        <GestureHandlerRootView style={{ flex: 1 }}>
          <KeyboardProvider>
            <AuthProvider>
              <RootLayoutNav fontsReady={loaded || Boolean(error)} />
            </AuthProvider>
          </KeyboardProvider>
        </GestureHandlerRootView>
      </QueryClientProvider>
    </>
  );
}

// The native touch wrapper adds a View absent from statically rendered HTML.
export default Sentry && Platform.OS !== 'web' ? Sentry.wrap(Layout) : Layout;
