import { useRouter } from 'expo-router';
import PreferencesScreen from '@/components/onboarding/PreferencesScreen';

export default function ChooseInterests() {
  const router = useRouter();
  return <PreferencesScreen onBack={() => router.dismissTo('/onboarding/create-profile')} />;
}
