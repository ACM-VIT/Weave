import { isValidEmail } from '@/utils/email';
import { passwordPolicyError } from '@/utils/password-policy';
import { KeyboardForm } from '@/components/keyboard/keyboard-layout';
import { useRouter } from "expo-router";
import { useRef, useState } from "react";
import {
    Text,
    View,
} from "react-native";
import { register } from "../../api/auth";
import { useOAuth } from "../../hooks/useOAuth";

import AuthFooter from "@/components/Auth/AuthFooter";
import LoginInput from "@/components/Auth/LoginInput";
import BrandWord from "@/components/Auth/BrandWord";
import TermsFooter from "@/components/Auth/TermsFooter";
import { GithubIcon, GoogleIcon } from "@/components/Auth/icons";
import LogoCircle from "@/components/Auth/LogoCircle";
import OrDivider from "@/components/Auth/OrDivider";
import PasswordRules from "@/components/Auth/PasswordRules";
import PrimaryButton from "@/components/Auth/PrimaryButton";
import SectionLabel from "@/components/Auth/SectionLabel";
import SocialButton from "@/components/Auth/SocialButton";
import DateOfBirthField from "@/components/Auth/date-of-birth-field";
import { isValidDateOfBirth } from "@/utils/date-of-birth";
import { isValidUsername, normalizeUsername, USERNAME_GUIDANCE } from "@/utils/username";

export default function SignUpEmail() {
  const router = useRouter();
  const { signInWithProvider, isLoading: oauthLoading, error: oauthError } = useOAuth();

  const [fullName, setFullName] = useState("");
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [dateOfBirth, setDateOfBirth] = useState("");

  const [confirmationEmail, setConfirmationEmail] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");

  const passwordError = passwordPolicyError(password);
  const isPasswordValid = passwordError === null;

  const isEmailValid = isValidEmail(email);
  const pending = useRef(false);
  const normalizedUsername = normalizeUsername(username);
  const isUsernameValid = isValidUsername(username);
  const isDateOfBirthValid = isValidDateOfBirth(dateOfBirth);

  const isFormValid = fullName.trim().length > 0
    && isUsernameValid
    && isDateOfBirthValid
    && isEmailValid
    && isPasswordValid
    && !isLoading;

  const getValidationMessage = () => {
    if (!fullName.trim()) return 'Enter your name.';
    if (!isUsernameValid) return USERNAME_GUIDANCE;
    if (!isDateOfBirthValid) return 'Select your date of birth.';
    if (!isEmailValid) return 'Enter a valid email address.';
    if (passwordError) return passwordError;
    return '';
  };

  const handleRegister = async () => {
    if (pending.current || oauthLoading) return;
    if (!isFormValid) {
      const validationMessage = getValidationMessage();
      setErrorMsg(validationMessage);
      return;
    }
    pending.current = true;
    setIsLoading(true);
    setErrorMsg("");
    try {
      await register(email.trim(), password, fullName.trim(), normalizedUsername, dateOfBirth);
      setConfirmationEmail(email.trim());
      setPassword('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Couldn’t create your account. Try again.');
    } finally {
      pending.current = false;
      setIsLoading(false);
    }
  };

  const handleOAuth = (provider: 'github' | 'google') => {
    void signInWithProvider(provider, 'signup');
  };

  if (confirmationEmail) return (
    <KeyboardForm className="flex-1 bg-black" contentContainerStyle={{flexGrow:1,justifyContent:'center',padding:32}}>
      <View className="w-full max-w-[450px] self-center">
        <LogoCircle size={56} />
        <Text className="text-white text-[28px] font-nataBold mt-6">Check your email</Text>
        <Text accessibilityLiveRegion="polite" className="text-[#8A898F] text-[15px] leading-6 font-nata mt-3 mb-7">
          Open the confirmation link sent to {confirmationEmail}, then sign in to finish setting up Weave. Check your spam folder if it hasn’t arrived.
        </Text>
        <PrimaryButton label="Continue to login" onPress={()=>router.replace('/(auth)/login')} />
        <AuthFooter prompt="Wrong address or no email?" linkLabel="Try again" onPress={()=>setConfirmationEmail('')} />
      </View>
    </KeyboardForm>
  );

  return (
      <KeyboardForm
        className="flex-1 bg-[#000000]"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: 40, flexGrow: 1 }}
        keyboardShouldPersistTaps="handled"
      >
        <View className="px-5 pt-6 w-full" style={{ maxWidth: 450, alignSelf: 'center' }}>

          <View className="flex-row items-center gap-4">
            <LogoCircle size={56} />
            <View className="flex-1 min-w-0">
              <Text className="font-nata text-[14px] text-[#B8B8C0]">Sign up with email</Text>
              <BrandWord className="font-nataBold text-[28px]" />
            </View>
          </View>

          <View className="mt-2">

            <SectionLabel title="Name" />
            <LoginInput
              placeholder="Enter your name"
              autoComplete="name"
              value={fullName}
              onChangeText={setFullName}
            />

            <SectionLabel title="Username" />
            <LoginInput
              placeholder="Choose your username"
              autoComplete="username"
              value={username}
              onChangeText={setUsername}
              autoCapitalize="none"
            />
            {username.length > 0 && !isUsernameValid ? (
              <Text className="text-[#FF453A] text-[13px] font-nata mt-1 ml-1">
                {USERNAME_GUIDANCE}
              </Text>
            ) : null}

            <SectionLabel title="Date of Birth" />
            <DateOfBirthField value={dateOfBirth} onChange={setDateOfBirth} />
            {dateOfBirth.length > 0 && !isDateOfBirthValid ? (
              <Text className="text-[#FF453A] text-[13px] font-nata mt-1 ml-1">
                Select a valid date of birth.
              </Text>
            ) : null}

            <SectionLabel title="Email Address" />
            <LoginInput
              placeholder="Enter your email"
              autoComplete="email"
              value={email}
              onChangeText={setEmail}
              autoCapitalize="none"
              keyboardType="email-address"
            />
            {email.trim().length > 0 && !isEmailValid && (
              <Text className="text-[#FF453A] text-[13px] font-nata mt-1 ml-1">
                Please enter a valid email address.
              </Text>
            )}

            <SectionLabel title="Password" />
            <LoginInput
              placeholder="Create a password"
              autoComplete="new-password"
              returnKeyType="done"
              onSubmitEditing={handleRegister}
              secureTextEntry
              value={password}
              onChangeText={setPassword}
            />

            <PasswordRules password={password} />

            {errorMsg ? (
              <Text accessibilityRole="alert" className="text-[#FF7068] text-[14px] font-nata mt-2 text-center">
                {errorMsg}
              </Text>
            ) : null}

            <View className="mt-5">
              <PrimaryButton
                label={isLoading ? "Creating..." : "Create Account"}
                onPress={handleRegister}
                disabled={isLoading || oauthLoading}
              />
            </View>

          </View>

          <TermsFooter agreement />
          <View className="mt-4">
            <OrDivider />
          </View>

          <View className="mt-4 gap-y-3">
              <SocialButton
                  label={oauthLoading ? "Opening..." : "Continue with GitHub"}
                  icon={
                    <GithubIcon
                      color={oauthLoading ? "rgba(235,235,245,0.35)" : "#FFFFFF"}
                    />
                  }
                  showChevron
                  disabled={isLoading || oauthLoading}
                  onPress={() => handleOAuth('github')}
              />

              <SocialButton
                  label={oauthLoading ? "Opening..." : "Continue with Google"}
                  icon={<GoogleIcon />}
                  showChevron
                  disabled={isLoading || oauthLoading}
                  onPress={() => handleOAuth('google')}
              />
          </View>

          {oauthError ? (
            <Text className="text-[#FF453A] text-[13px] font-nata mt-3 text-center">
              {oauthError}
            </Text>
          ) : null}

          <AuthFooter
              prompt="Already have an account?"
              linkLabel="Log in"
              onPress={() => router.replace("/(auth)/login")}
          />

        </View>
      </KeyboardForm>
  );
}
