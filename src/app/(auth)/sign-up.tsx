import { useRouter } from 'expo-router';
import { Text, View } from 'react-native';
import { KeyboardForm } from '@/components/keyboard/keyboard-layout';
import TermsFooter from '@/components/Auth/TermsFooter';
import { useOAuth } from '../../hooks/useOAuth';

import AuthFooter from '@/components/Auth/AuthFooter';
import BrandWord from '@/components/Auth/BrandWord';
import { GithubIcon, GoogleIcon, MailIcon } from '@/components/Auth/icons';
import LogoCircle from '@/components/Auth/LogoCircle';
import OrDivider from '@/components/Auth/OrDivider';
import SocialButton from '@/components/Auth/SocialButton';

export default function SignUpScreen() {
  const router = useRouter();
  const { signInWithProvider, isLoading: oauthLoading, error: oauthError } = useOAuth();

  return (
    <View className="flex-1 bg-[#000000]">
      <KeyboardForm
        contentContainerStyle={{
          paddingVertical: 20,
          paddingHorizontal: 20,
          flexGrow: 1,
          justifyContent: 'center',
        }}
        showsVerticalScrollIndicator={false}
      >
        <View style={{ maxWidth: 450, width: '100%', alignSelf: 'center' }}>
          <View className="items-center mb-3">
            <LogoCircle size={88} />
          </View>

        <View className="mb-6 items-center">
          <Text className="text-white text-3xl leading-tight text-center font-nataBold">
            Join{' '}
            <BrandWord className="font-nataBold" />
          </Text>
          <Text className="text-[rgba(235,235,245,0.6)] text-sm mt-2 text-center font-nata">
            Find GitHub projects you’ll want to build with.
          </Text>
        </View>

        <View className="gap-y-3">
          <SocialButton
            label={oauthLoading ? "Opening..." : "Continue with GitHub"}
            icon={
              <GithubIcon
                size={20}
                color={oauthLoading ? "rgba(235,235,245,0.35)" : "#FFFFFF"}
              />
            }
            showChevron
            disabled={oauthLoading}
            onPress={() => signInWithProvider('github', 'signup')}
          />
          <SocialButton
            label={oauthLoading ? "Opening..." : "Continue with Google"}
            icon={<GoogleIcon size={20} />}
            showChevron
            disabled={oauthLoading}
            onPress={() => signInWithProvider('google', 'signup')}
          />
          <SocialButton
            label="Continue with Email"
            icon={<MailIcon size={20} color="#63E08A" />}
            showChevron
            disabled={oauthLoading}
            onPress={() => router.push('/(auth)/sign-up-email')}
          />
        </View>

        {oauthError ? (
          <Text className="text-[#FF453A] text-[13px] font-nata mt-3 text-center">
            {oauthError}
          </Text>
        ) : null}

        <View className="mt-4">
          <OrDivider />
        </View>

        <AuthFooter
          prompt="Already have an account?"
          linkLabel="Log in"
          onPress={() => router.replace('/(auth)/login')}
        />

        <TermsFooter agreement />
        </View>
      </KeyboardForm>
    </View>
  );
}
