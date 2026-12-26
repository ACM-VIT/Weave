import { isValidEmail } from '@/utils/email';
import { useRouter } from 'expo-router';
import { useRef, useState } from 'react';
import { Text, type TextInput, View } from 'react-native';

import { login } from '@/api/auth';
import AuthFooter from '@/components/Auth/AuthFooter';
import BrandWord from '@/components/Auth/BrandWord';
import ForgotPassword from '@/components/Auth/ForgotPassword';
import { GithubIcon, GoogleIcon } from '@/components/Auth/icons';
import LoginInput from '@/components/Auth/LoginInput';
import LogoCircle from '@/components/Auth/LogoCircle';
import OrDivider from '@/components/Auth/OrDivider';
import PrimaryButton from '@/components/Auth/PrimaryButton';
import SocialButton from '@/components/Auth/SocialButton';
import TermsFooter from '@/components/Auth/TermsFooter';
import { KeyboardForm } from '@/components/keyboard/keyboard-layout';
import { useOAuth } from '@/hooks/useOAuth';
import { useAuth } from '@/store/AuthContext';

export default function LoginScreen() {
  const router = useRouter();
  const { setSession } = useAuth();
  const { signInWithProvider, isLoading: oauthLoading, error: oauthError } = useOAuth();
  const passwordInput = useRef<TextInput>(null);
  const pending = useRef(false);
  const [method, setMethod] = useState<'email' | 'github' | 'google'>('email');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const busy = isLoading || oauthLoading;
  const disabled = busy || !email.trim() || !password;

  const handleLogin = async () => {
    if (disabled || pending.current) return;
    setMethod('email');
    if (!isValidEmail(email)) {
      setErrorMsg('Enter a valid email address.');
      return;
    }
    pending.current = true;
    setIsLoading(true);
    setErrorMsg('');
    try {
      await setSession(await login(email.trim(), password));
    } catch (error) {
      setErrorMsg(error instanceof TypeError
        ? 'Couldn’t connect. Check your connection and try again.'
        : error instanceof Error ? error.message : 'Couldn’t sign in. Try again.');
    } finally {
      pending.current = false;
      setIsLoading(false);
    }
  };

  const openProvider = async (provider: 'github' | 'google') => {
    if (pending.current || busy) return;
    pending.current = true;
    setMethod(provider);
    setErrorMsg('');
    try {
      await signInWithProvider(provider);
    } finally {
      pending.current = false;
    }
  };

  return (
    <KeyboardForm className="flex-1 bg-black" showsVerticalScrollIndicator={false}
      contentContainerStyle={{ paddingVertical: 16, justifyContent: 'center' }}>
      <View className="w-full self-center px-5" style={{ maxWidth: 440 }}>
        <View className="flex-row items-center mb-5">
          <LogoCircle size={56} />
          <Text accessibilityRole="header" className="flex-1 ml-2 text-white text-[25px] font-nataBold">
            Sign in to <BrandWord />
          </Text>
        </View>
        <Text className="text-white text-[15px] font-nataSemiBold mb-2">Email</Text>
        <LoginInput
          placeholder="you@example.com" accessibilityLabel="Email" value={email}
          onChangeText={value => { setEmail(value); setErrorMsg(''); }}
          autoCapitalize="none" autoCorrect={false} autoComplete="username"
          keyboardType="email-address" returnKeyType="next" submitBehavior="submit"
          onSubmitEditing={() => passwordInput.current?.focus()}
        />
        <View className="flex-row flex-wrap items-center justify-between">
          <Text className="text-white text-[15px] font-nataSemiBold">Password</Text>
          <ForgotPassword disabled={busy} onPress={() => router.push('/(auth)/forgot-password')} />
        </View>
        <LoginInput
          ref={passwordInput} placeholder="Enter your password" accessibilityLabel="Password"
          secureTextEntry value={password} returnKeyType="go" onSubmitEditing={handleLogin}
          onChangeText={value => { setPassword(value); setErrorMsg(''); }}
        />
        {errorMsg ? <Text accessibilityRole="alert" className="text-[#FF8994] text-[14px] font-nata mt-3">
          {errorMsg}
        </Text> : null}
        <View className="my-4">
          <PrimaryButton label={isLoading ? 'Signing in…' : 'Sign in'} onPress={handleLogin}
            disabled={disabled} accessibilityState={{ disabled, busy: isLoading }} />
        </View>
        <OrDivider />
        <View className="mt-3 gap-3">
          <SocialButton label={oauthLoading && method === 'github' ? 'Opening GitHub…' : 'Continue with GitHub'}
            icon={<GithubIcon color="#FFFFFF" />} disabled={busy} onPress={() => openProvider('github')} />
          <SocialButton label={oauthLoading && method === 'google' ? 'Opening Google…' : 'Continue with Google'}
            icon={<GoogleIcon />} disabled={busy} onPress={() => openProvider('google')} />
        </View>
        {method !== 'email' && oauthError ? (
          <Text accessibilityRole="alert" className="text-[#FF8994] text-[14px] font-nata mt-3">{oauthError}</Text>
        ) : null}
        <AuthFooter prompt="New to Weave?" linkLabel="Sign up" onPress={() => router.push('/(auth)/sign-up')} />
        <TermsFooter />
      </View>
    </KeyboardForm>
  );
}
