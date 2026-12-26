import { KeyboardForm } from '@/components/keyboard/keyboard-layout';
import { useRouter } from "expo-router";
import { useState } from "react";
import { Text, View } from "react-native";
import { useOnboarding } from "@/store/OnboardingContext";
import { useAuth } from "@/store/AuthContext";
import { isValidDateOfBirth } from "@/utils/date-of-birth";
import { isValidUsername, normalizeUsername, USERNAME_GUIDANCE } from "@/utils/username";

import ProgressBar from "@/components/onboarding/ProgressBar";
import DateOfBirthField from "@/components/Auth/date-of-birth-field";
import PrimaryButton from "@/components/Auth/PrimaryButton";
import ProfileInput from "@/components/Auth/ProfileInput";
import ProfileTextArea from "@/components/Auth/ProfileTextArea";
import TermsFooter from "@/components/Auth/TermsFooter";

export default function CreateProfile() {
  const router = useRouter();
  const { data, updateData } = useOnboarding();
  const { user } = useAuth();

  const [fullName, setFullName] = useState(data.full_name ?? user?.full_name ?? "");
  const [username, setUsername] = useState(data.username ?? user?.username ?? "");
  const [dateOfBirth, setDateOfBirth] = useState(data.date_of_birth ?? user?.date_of_birth ?? "");
  const [bio, setBio] = useState(data.bio ?? user?.bio ?? "");

  const normalizedUsername = normalizeUsername(username);
  const isFullNameValid = fullName.trim().length > 0;
  const isUsernameValid = isValidUsername(username);
  const isDateOfBirthValid = isValidDateOfBirth(dateOfBirth);
  const isProfileValid = isFullNameValid && isUsernameValid && isDateOfBirthValid;

  const continueToInterests = () => {
    if (isProfileValid) {
      updateData({
        username: normalizedUsername,
        full_name: fullName.trim(),
        date_of_birth: dateOfBirth,
        bio,
      });
      router.push("/onboarding/step1");
    }
  };

  return (
    <KeyboardForm
      className="flex-1 bg-[#000000]"
      showsVerticalScrollIndicator={false}
      contentContainerStyle={{ paddingBottom: 50 }}
    >
      <View className="px-5 w-full" style={{ maxWidth: 490, alignSelf: 'center' }}>
        <ProgressBar step={1} />
        <Text accessibilityRole="header" className="text-white text-[27px] font-nataBold">
          Set up your profile
        </Text>
        <Text className="text-[#B9B9C3] text-[14px] leading-5 mt-2 font-nata">
          Your name, username and bio are public.
        </Text>
        <View className="mt-4">
          <ProfileInput
            title="Full Name"
            placeholder="Enter your full name"
            value={fullName}
            onChangeText={setFullName}
          />

          <View className="mt-3">
            <ProfileInput
              title="Username"
              placeholder="Choose a username"
              value={username}
              onChangeText={setUsername}
            />
          </View>

          {username.length > 0 && !isUsernameValid ? (
            <Text className="text-[#FF453A] text-[13px] font-nata mt-1 ml-1">
              {USERNAME_GUIDANCE}
            </Text>
          ) : null}

          <View className="mt-3">
            <Text className="text-white text-[15px] mb-2 font-nata">Date of birth</Text>
            <DateOfBirthField value={dateOfBirth} onChange={setDateOfBirth} />
            {dateOfBirth.length > 0 && !isDateOfBirthValid ? (
              <Text className="text-[#FF453A] text-[13px] font-nata mt-1 ml-1">
                Select a valid date of birth.
              </Text>
            ) : null}
          </View>
        </View>

        <View className="mt-4">
          <ProfileTextArea value={bio} onChangeText={setBio} />
        </View>

        <View className="mt-4">
          <PrimaryButton
            label="Continue"
            onPress={continueToInterests}
            disabled={!isProfileValid}
          />
        </View>

        <TermsFooter />

      </View>
    </KeyboardForm>
  );
}
