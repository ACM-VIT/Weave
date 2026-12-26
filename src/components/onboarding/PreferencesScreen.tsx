import { useRef, useState } from 'react';
import { Platform, Pressable, Text, TextInput, View } from 'react-native';
import { KeyboardForm } from '@/components/keyboard/keyboard-layout';
import { Check } from 'lucide-react-native';
import ProgressBar from '@/components/onboarding/ProgressBar';
import { SKILL_CATEGORIES } from '@/constants/onboarding';
import PrimaryButton from '@/components/onboarding/PrimaryButton';
import { useAuth } from '../../store/AuthContext';
import { useOnboarding } from '../../store/OnboardingContext';
import { GitHubImportPanel } from './GitHubImportPanel';

// Broad choices use the existing taxonomy; detailed skills are no longer a questionnaire.
const TOPICS = [
  { id: 'web', label: 'Frontend', interest: 'frontend' },
  { id: 'backend', label: 'Backend & APIs', interest: 'backend' },
  { id: 'data', label: 'AI & ML', interest: 'machine learning' },
  { id: 'devops', label: 'Cloud & DevOps', interest: 'cloud' },
  { id: 'databases', label: 'Databases', interest: 'database' },
  { id: 'mobile', label: 'Mobile apps', interest: 'mobile' },
  { id: 'systems', label: 'Systems', interest: 'system' },
];

export default function PreferencesScreen({ onBack }: { onBack?: () => void }) {
  const { data, updateData, githubImportRevision } = useOnboarding();
  const { user, checkOnboardingStatus, completeOnboarding: saveOnboarding,
    reconcileOnboarding, retryOnboarding, onboardingSave } = useAuth();
  const [importMode, setImportMode] = useState(false);
  const [technologyDraft, setTechnologyDraft] = useState<string>();
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const submitting = useRef(false);
  const technologies = technologyDraft ?? (data.tech_stack ?? []).join(', ');
  const parsedTechnologies = (value: string) => value.split(',').map(value => value.trim()).filter(Boolean);
  const selected = data.skills ?? [];
  const needsConfirmation = ['unknown', 'checking', 'retryable'].includes(onboardingSave.status);
  const blocked = isSubmitting || onboardingSave.status !== 'idle';

  const toggleTopic = (id: string, interest: string) => {
    updateData(previous => {
      const skills = previous.skills ?? [];
      const removing = skills.includes(id);
      return {
        skills: removing ? skills.filter(value => value !== id) : [...skills, id],
        // The context prunes interests belonging to removed categories and keeps retained drafts.
        interests: removing ? previous.interests ?? [] : [...new Set([...(previous.interests ?? []), interest])],
      };
    });
  };
  const finish = async () => {
    if (!selected.length || blocked || submitting.current) return;
    submitting.current = true;
    setIsSubmitting(true);
    setErrorMsg('');
    try {
      const tech_stack = parsedTechnologies(technologies);
      await saveOnboarding({ ...data, username: data.username ?? '', full_name: data.full_name ?? '',
        date_of_birth: data.date_of_birth ?? '', skills: selected, interests: data.interests ?? [], tech_stack });
      // Auth's confirmed completion controls navigation, including uncertain-write recovery.
    } catch (error) {
      setErrorMsg(error instanceof Error ? error.message : 'Failed to save preferences.');
    } finally {
      submitting.current = false;
      setIsSubmitting(false);
    }
  };
  const checkSaveStatus = async () => {
    setErrorMsg('');
    try { await reconcileOnboarding(); }
    catch (error) { setErrorMsg(error instanceof Error ? error.message : 'Could not check save status. Try again.'); }
  };
  const retrySavedPreferences = async () => {
    setErrorMsg('');
    try { await retryOnboarding(); }
    catch (error) { setErrorMsg(error instanceof Error ? error.message : 'Could not retry your saved preferences. Check save status.'); }
  };

  return <KeyboardForm style={{ flex: 1, backgroundColor: '#000000' }}
    contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 16, paddingBottom: 28 }} showsVerticalScrollIndicator={false}>
    <View style={{ maxWidth: 450, width: '100%', alignSelf: 'center' }}>
      <ProgressBar step={2} onBack={importMode ? undefined : onBack} disabled={blocked} />
      {importMode && user ? <GitHubImportPanel key={`${user.user_id}:${githubImportRevision}`}
        userId={user.user_id} onSaved={checkOnboardingStatus} onManual={() => setImportMode(false)}
        identityDraft={{ username: data.username ?? '', full_name: data.full_name ?? '', date_of_birth: data.date_of_birth ?? '', bio: data.bio }} />
        : <>
          <Text accessibilityRole="header" style={{ color: '#FFFFFF', fontFamily: 'NataSans-Bold', fontSize: 27, lineHeight: 34 }}>
            Pick your interests
          </Text>
          <Text style={{ color: '#B9B9C3', fontFamily: 'NataSans-Regular', fontSize: 14, lineHeight: 21, marginTop: 8, marginBottom: 20 }}>
            Choose at least one topic. We’ll use it to find projects for your Home feed.
          </Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 10 }}>
            {TOPICS.map(topic => {
              const checked = selected.includes(topic.id);
              return <Pressable key={topic.id} accessibilityRole="checkbox" accessibilityLabel={topic.label}
                accessibilityState={{ checked, disabled: blocked }} aria-checked={checked} disabled={blocked}
                {...(Platform.OS === 'web' ? { onKeyDown: (event: React.KeyboardEvent) => {
                  if (event.key === ' ') {
                    event.preventDefault();
                    if (!event.repeat && !blocked) toggleTopic(topic.id, topic.interest);
                  }
                } } : {})}
                onPress={() => toggleTopic(topic.id, topic.interest)}
                style={{ width: '48%', minHeight: 56, paddingHorizontal: 9, paddingVertical: 12, borderRadius: 12,
                  flexDirection: 'row', alignItems: 'center', borderWidth: 1,
                  borderColor: checked ? '#63E08A' : 'rgba(255,255,255,0.14)',
                  backgroundColor: checked ? '#2C2C2E' : '#1C1C1E' }}>
                <View style={{ width: 24, height: 24, marginRight: 7, alignItems: 'center', justifyContent: 'center' }}>
                  {checked ? <View style={{ width: 22, height: 22, borderRadius: 11, backgroundColor: '#63E08A', alignItems: 'center', justifyContent: 'center' }}>
                    <Check size={14} color="#071009" strokeWidth={3} />
                  </View> : SKILL_CATEGORIES.find(category => category.id === topic.id)?.icon}
                </View>
                <Text style={{ flex: 1, color: '#FFFFFF', fontFamily: 'NataSans-Medium', fontSize: 13, lineHeight: 19 }}>{topic.label}</Text>
              </Pressable>;
            })}
          </View>
          <Text style={{ color: '#B9B9C3', fontFamily: 'NataSans-Regular', fontSize: 14, marginTop: 18, marginBottom: 8 }}>Technologies (optional)</Text>
          <TextInput accessibilityLabel="Technologies (optional)" placeholder="Python, React, Docker" placeholderTextColor="#A6A6AE"
            value={technologies} onChangeText={value => {
              setTechnologyDraft(value);
              updateData({ tech_stack: parsedTechnologies(value) });
            }}
            editable={!blocked} autoCapitalize="none" autoCorrect={false}
            style={{ color: '#FFFFFF', backgroundColor: '#1C1C1E', borderColor: '#303032', borderWidth: 1,
              borderRadius: 12, paddingHorizontal: 14, paddingVertical: 14, fontFamily: 'NataSans-Regular', fontSize: 14 }} />
          {onboardingSave.message || errorMsg ? <Text accessibilityLiveRegion="polite"
            style={{ color: '#FF453A', fontSize: 14, marginTop: 16 }}>{onboardingSave.message || errorMsg}</Text> : null}
          {needsConfirmation ? <View style={{ marginTop: 16 }}>
            <PrimaryButton title={onboardingSave.status === 'checking' ? 'Checking save...' : 'Check save status'}
              onPress={checkSaveStatus} disabled={onboardingSave.status === 'checking' || isSubmitting} />
          </View> : null}
          {onboardingSave.status === 'retryable' ? <View style={{ marginTop: 12 }}>
            <Text style={{ color: 'rgba(235,235,245,0.6)', fontSize: 14, marginBottom: 8 }}>Retries your originally submitted preferences.</Text>
            <PrimaryButton title="Retry saved preferences" onPress={retrySavedPreferences} disabled={isSubmitting} />
          </View> : null}
          <View style={{ marginTop: 24 }}>
            <PrimaryButton title={isSubmitting ? 'Saving...' : 'Finish'} onPress={finish} disabled={!selected.length || blocked} />
          </View>
          {user ? <Pressable accessibilityRole="button" accessibilityLabel="Use GitHub public activity instead" disabled={blocked}
            accessibilityState={{ disabled: blocked }} onPress={() => setImportMode(true)} style={{ padding: 16, alignItems: 'center' }}>
            <Text style={{ color: '#63E08A', fontFamily: 'NataSans-Medium', fontSize: 14, textAlign: 'center' }}>Use GitHub public activity instead</Text>
          </Pressable> : null}
        </>}
    </View>
  </KeyboardForm>;
}
