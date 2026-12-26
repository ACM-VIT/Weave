import { ProfilePhotoEditor } from '@/components/profile/ProfilePhotoEditor'
import { TabScreen } from '@/components/navigation/TabScreen';
import GitHubIcon from '@/assets/icons/github.svg';
import { useReducedMotion } from 'react-native-reanimated';
import { KeyboardForm } from '@/components/keyboard/keyboard-layout';
import React, { useRef, useState } from "react"
import { ActivityIndicator, Modal, Pressable, Text, View, useWindowDimensions } from "react-native"
import { LogOut } from "lucide-react-native"
import { router, type Href } from "expo-router"
import { SafeAreaProvider, useSafeAreaInsets } from "react-native-safe-area-context"
import { useQuery } from "@tanstack/react-query"
import { apiV2ForOwner } from '@/api/owner-request'
import { authSessionLifecycle } from '@/api/session-lifecycle'
import ProfileInput from '@/components/Auth/ProfileInput'
import ProfileTextArea from '@/components/Auth/ProfileTextArea'
import PrimaryButton from '@/components/Auth/PrimaryButton'
import { useProfileSections } from "@/hooks/useProfileSections"
import { ProfileHeader } from "@/components/profile/ProfileHeader"
import { ProfileContentLists } from "@/components/profile/ProfileContentLists"
import { CreateListPopup } from '@/components/profile/CreateListPopup'
import { ConnectionSheet, type ProfileStatType } from "@/components/connection-sheet"
import { useAuth } from "@/store/AuthContext"
import { formatCompactCount } from "@/utils/format-count"
import { isValidUsername, USERNAME_GUIDANCE, USERNAME_MAX_LENGTH } from "@/utils/username"
import { loadPinnedRepositories } from "@/services/pinnedRepositoryStorage"
import { GitHubPreferencesPopup } from '@/components/profile/GitHubPreferencesPopup'
import { APP_THEME, REFERENCE_THEME } from '@/constants/theme'
import { repositoryHref } from '@/utils/repository-links'

function boardHref(params: Record<string, string>): Href {
  // The route is introduced by the incoming merge; Expo's ignored generated
  // route declaration can remain stale until the next development server run.
  return { pathname: "/board", params } as unknown as Href
}

export default function ProfileTab() {
  const { user } = useAuth()
  return <TabScreen>{user && <ProfileScreen key={user.user_id} />}</TabScreen>
}

function ProfileScreen() {
  const { width, height, fontScale } = useWindowDimensions()
  const insets = useSafeAreaInsets()
  const { user, signOut, checkOnboardingStatus, updateUserProfile } = useAuth()
  const isTablet = width >= 768
  const isCompact = height < 750 || width < 360
  const reducedMotion = useReducedMotion()
  const [editVisible, setEditVisible] = useState(false)
  const [createListOwner, setCreateListOwner] = useState<string | null>(null)
  const [photoVisible, setPhotoVisible] = useState(false)
  const [githubPreferencesVisible, setGithubPreferencesVisible] = useState(false)
  const [logoutVisible, setLogoutVisible] = useState(false)
  const [loggingOut, setLoggingOut] = useState(false)
  const [logoutError, setLogoutError] = useState("")
  const name = typeof user?.full_name === "string" ? user.full_name : ""
  const job = typeof user?.bio === "string" ? user.bio : ""
  const username = user?.username ?? ""
  const [draft, setDraft] = useState({ name, job, username })
  const submitting = useRef(false)
  const [isSaving, setIsSaving] = useState(false)
  const [editError, setEditError] = useState("")
  const [statSheetType, setStatSheetType] = useState<ProfileStatType | null>(null)
  const [contentTab, setContentTab] = useState({owner:user?.user_id,section:'Repositories' as 'Repositories'|'Lists'})
  const activeSection = contentTab.owner === user?.user_id ? contentTab.section : 'Repositories'
  const sections = useProfileSections(user?.user_id)
  const pinnedRepositoriesQuery = useQuery({
    queryKey: ["pinned-repositories", user?.user_id],
    enabled: Boolean(user?.user_id),
    queryFn: () => loadPinnedRepositories(user!.user_id),
    staleTime: Infinity,
  })
  const openEditor = () => {
    setDraft({ name, job, username })
    setEditError("")
    setEditVisible(true)
  }

  const saveDetails = async () => {
    if (submitting.current || !user) return
    const next = { full_name: draft.name.trim(), bio: draft.job.trim(), username: draft.username.trim() }
    if (!next.full_name) return setEditError("Name is required.")
    if (!isValidUsername(next.username)) return setEditError(USERNAME_GUIDANCE)
    const owner = user.user_id
    const generation = authSessionLifecycle.currentGeneration()
    submitting.current = true
    setIsSaving(true)
    setEditError("")
    try {
      const saved = await apiV2ForOwner<{
        user_id: string
        full_name: string | null
        bio: string | null
        username: string
        profile_version: string
      }>(owner, "/users/me", { method: "PATCH", body: JSON.stringify(next) })
      if (!authSessionLifecycle.isCurrent(generation)) return
      if (saved.user_id !== owner) throw new Error("Could not confirm the saved profile.")
      updateUserProfile(owner, generation, {
        username: saved.username, full_name: saved.full_name, bio: saved.bio, profile_version: saved.profile_version,
      })
      setEditVisible(false)
    } catch (error) {
      if (authSessionLifecycle.isCurrent(generation)) {
        setEditError(error instanceof Error && !(error instanceof TypeError)
          ? error.message : "Couldn’t save your profile. Check your connection and try again.")
      }
    } finally {
      submitting.current = false
      if (authSessionLifecycle.isCurrent(generation)) setIsSaving(false)
    }
  }

  const confirmLogout = async () => {
    setLoggingOut(true)
    setLogoutError("")
    try {
      await signOut()
      setLogoutVisible(false)
      router.replace("/(auth)/login")
    } catch (error) {
      setLogoutError(error instanceof Error ? error.message : "Unable to log out.")
    } finally {
      setLoggingOut(false)
    }
  }

  const stats = [
    { value: formatCompactCount(user?.likes_given_count), label: "likes given", onPress: () => setStatSheetType("likes") },
    { value: formatCompactCount(user?.saved_repos_count), label: "saved", onPress: () => setStatSheetType("saved") },
    { value: formatCompactCount(user?.followers_count), label: "followers", onPress: () => setStatSheetType("followers") },
    { value: formatCompactCount(user?.following_count), label: "following", onPress: () => setStatSheetType("following") },
  ]

  const horizontalPadding = isTablet ? 48 : 24
  const header = (
      <View className="w-full" style={{ maxWidth: isTablet ? 760 : 600, gap: isTablet ? 34 : 28 }}>
        <View className="w-full" style={{ gap: isTablet ? 34 : 28 }}>
          <View className="w-full" style={{ gap: isTablet ? 30 : 25 }}>
            <ProfileHeader username={username} name={name} job={job} avatarUrl={user?.avatar_url} isTablet={isTablet} isCompact={width / fontScale < 360} stats={stats} onEdit={openEditor} onChangePhoto={() => setPhotoVisible(true)} onLogout={() => { setLogoutError(""); setLogoutVisible(true) }}
              onSafety={() => router.push('/account' as Href)}
              onGitHubPreferences={() => setGithubPreferencesVisible(true)} githubPreferencesVisible={githubPreferencesVisible}
              githubIcon={<GitHubIcon width={20} height={20} fill={APP_THEME.primary} />} />
          </View>

          <View className="w-full" style={{ gap: isTablet ? 22 : 18 }}>
            <View accessibilityRole="tablist" style={{flexDirection:'row',borderRadius:13,overflow:'hidden',backgroundColor:'#151515',borderWidth:.5,borderColor:REFERENCE_THEME.separator}}>
              {(['Repositories','Lists'] as const).map(section => <Pressable key={section} accessibilityRole="tab" aria-selected={activeSection===section} accessibilityState={{selected:activeSection===section}}
                onPress={()=>setContentTab({owner:user?.user_id,section})}
                style={{flex:1,minHeight:isCompact?44:48,alignItems:'center',justifyContent:'center',borderRadius:13,backgroundColor:activeSection===section?APP_THEME.primary:'transparent'}}>
                <Text style={{fontFamily:'NataSans-SemiBold',fontSize:14,lineHeight:18,color:activeSection===section?APP_THEME.primaryForeground:'#99989E'}}>{section}</Text>
              </Pressable>)}
            </View>
          </View>
        </View>
      </View>

  )

  return (
    <View className="flex-1 bg-black">
      <ProfileContentLists
        viewer={user?.user_id} header={header} compact={isCompact}
        horizontalPadding={horizontalPadding} maxWidth={isTablet ? 760 : 600}
        paddingTop={Math.max(insets.top, 20) + (isTablet ? 40 : 28)}
        paddingBottom={Math.max(insets.bottom, 20) + (isTablet ? 28 : 16)}
        collections={sections.collections} pinned={pinnedRepositoriesQuery}
        section={activeSection}
        onCreateList={() => { if (user?.user_id) setCreateListOwner(user.user_id) }}
        openRepository={repository => router.push(repositoryHref(repository.id))}
        openList={params => router.push(boardHref(params))}
      />

      {user && createListOwner === user.user_id ? <CreateListPopup key={user.user_id} owner={user.user_id}
        onClose={() => setCreateListOwner(null)} /> : null}

      {photoVisible && user ? <ProfilePhotoEditor key={user.user_id} owner={user.user_id} onClose={() => setPhotoVisible(false)} /> : null}

      {user ? <GitHubPreferencesPopup visible={githubPreferencesVisible} userId={user.user_id}
        onClose={() => setGithubPreferencesVisible(false)} onSaved={checkOnboardingStatus} /> : null}

      <ConnectionSheet
        onClose={() => setStatSheetType(null)}
        onFollowingCountChange={() => {
          void checkOnboardingStatus().catch(() => undefined)
        }}
        onRepositoryPress={(href) => router.push(href)}
        type={statSheetType ?? "followers"}
        userId={user?.user_id}
        username={username}
        visible={statSheetType !== null}
      />

      <Modal visible={editVisible} animationType={reducedMotion ? "none" : "slide"} presentationStyle="pageSheet" onRequestClose={() => { if (!isSaving) setEditVisible(false) }}>
        <SafeAreaProvider>
          <KeyboardForm className="bg-[#080808]" contentContainerStyle={{ justifyContent: 'center', padding: 20 }}>
            <View style={{ width: '100%', maxWidth: 480, alignSelf: 'center', gap: 16 }}>
              <View className="gap-1">
                <Text accessibilityRole="header" className="text-white font-nataBold text-[27px]">Edit profile</Text>
                <Text className="text-[#B9B9C3] font-nata">These details are visible on your public profile.</Text>
              </View>
              <ProfileInput title="Name" placeholder="Your name" editable={!isSaving} value={draft.name}
                maxLength={100} onChangeText={name => setDraft(current => ({ ...current, name }))} />
              <ProfileInput title="Username" placeholder="Your username" editable={!isSaving} value={draft.username}
                maxLength={USERNAME_MAX_LENGTH} onChangeText={username => setDraft(current => ({ ...current, username }))} />
              <ProfileTextArea accessibilityLabel="Bio" editable={!isSaving} value={draft.job}
                onChangeText={job => setDraft(current => ({ ...current, job }))} />
              {editError ? <Text accessibilityRole="alert" selectable className="text-[#FF6878] font-nata">{editError}</Text> : null}
              <PrimaryButton label={isSaving ? "Saving…" : "Save changes"} onPress={saveDetails}
                accessibilityLabel="Save profile changes" accessibilityState={{ busy: isSaving, disabled: isSaving }} disabled={isSaving} />
              <Pressable disabled={isSaving} onPress={() => setEditVisible(false)} accessibilityRole="button"
                className="min-h-[48px] justify-center items-center">
                <Text className="text-white font-nataMedium">Cancel</Text>
              </Pressable>
            </View>
          </KeyboardForm>
        </SafeAreaProvider>
      </Modal>

      <Modal visible={logoutVisible} transparent animationType={reducedMotion ? 'none' : 'fade'} onRequestClose={() => setLogoutVisible(false)}>
        <View className="flex-1 bg-black/80 items-center justify-center px-[8%]">
          <View className="w-full max-w-[420px] bg-[#151515] rounded-[22px] p-[7%] items-center gap-4" style={{ borderCurve: "continuous", boxShadow: "0 12px 40px rgba(0,0,0,0.55)" }}>
            <View className="w-[18%] max-w-[68px] aspect-square rounded-full bg-[#232323] items-center justify-center"><LogOut size={27} color="#63E08A" /></View>
            <Text className="text-white font-nataBold text-xl text-center">Log out?</Text>
            <Text className="text-[#8A898F] font-nata text-sm text-center">Are you sure you want to log out of your account?</Text>
            {logoutError ? <Text selectable className="text-[#FF6878] font-nata text-sm text-center">{logoutError}</Text> : null}
            <View className="w-full flex-row gap-3">
              <Pressable disabled={loggingOut} onPress={() => setLogoutVisible(false)} className="flex-1 min-h-[48px] rounded-[13px] bg-[#292929] items-center justify-center"><Text className="text-white font-nataSemiBold">Cancel</Text></Pressable>
              <Pressable disabled={loggingOut} onPress={confirmLogout} className="flex-1 min-h-[48px] rounded-[13px] bg-[#63E08A] items-center justify-center">{loggingOut ? <ActivityIndicator color="#071009" /> : <Text className="text-[#071009] font-nataBold">Log out</Text>}</Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  )
}
