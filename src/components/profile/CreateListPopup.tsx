import { assertTokenOwner } from '@/api/access-token-owner';
import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { FolderPlus, X } from 'lucide-react-native';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { createRepositoryList, type ListDto } from '@/api/lists';
import { authSessionLifecycle } from '@/api/session-lifecycle';
import { profileContentInvalidationFilters } from '@/api/profile-section-queries';
import { getStorageItem } from '@/utils/storage';
import { KeyboardSurface } from '@/components/keyboard/keyboard-layout';
import { useModalScrollLock } from '@/hooks/use-modal-scroll-lock';

export function CreateListPopup({ owner, onClose }: { owner: string; onClose: () => void }) {
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const inFlight = useRef(false);
  const mounted = useRef(true);
  const client = useQueryClient();
  const generation = authSessionLifecycle.currentGeneration();
  useModalScrollLock(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const create = useMutation({
    mutationFn: async ({ name, generation }: { name: string; generation: number }) => {
      authSessionLifecycle.assertCurrent(generation);
      const token = await getStorageItem('access_token');
      authSessionLifecycle.assertCurrent(generation);
      assertTokenOwner(token, owner);
      return createRepositoryList({ name }, token);
    },
    onSuccess: (list, variables) => {
      if (!mounted.current || !authSessionLifecycle.isCurrent(variables.generation)) return;
      client.setQueryData<ListDto[]>(['profile-content', owner, 'collections'], (current = []) =>
        [...current.filter(item => item.id !== list.id), list]);
      void client.invalidateQueries(profileContentInvalidationFilters(owner));
      void client.invalidateQueries({ queryKey: ['repository-lists', owner] });
      onClose();
    },
    onError: (failure, variables) => {
      if (mounted.current && authSessionLifecycle.isCurrent(variables.generation)) {
        setError(failure instanceof Error ? failure.message : 'Could not create list.');
      }
    },
    onSettled: () => { inFlight.current = false; },
  });
  const submit = () => {
    if (!name.trim() || inFlight.current || create.isPending) return;
    inFlight.current = true;
    setError('');
    create.mutate({ name: name.trim(), generation });
  };
  const close = () => { if (!inFlight.current) onClose(); };
  return <Modal visible transparent animationType="fade" onRequestClose={close}>
    <KeyboardSurface style={{ backgroundColor:'rgba(0,0,0,0.72)' }}>
      <View style={{ flex:1,justifyContent:'center',alignItems:'center',padding:24 }}>
        <ScrollView showsVerticalScrollIndicator={false} bounces={false} overScrollMode="never" keyboardShouldPersistTaps="handled" style={{ flexGrow:0,width:'100%',maxWidth:350 }}
          contentContainerStyle={{ backgroundColor:'#1D1D1F',borderColor:'#333336',borderWidth:1,borderRadius:20,padding:20,gap:16 }}>
          <View style={{ flexDirection:'row',alignItems:'center',gap:12 }}>
            <FolderPlus size={24} color="#63E08A" />
            <Text accessibilityRole="header" style={{ flex:1,color:'#F7F7F8',fontFamily:'NataSans-Bold',fontSize:20 }}>New list</Text>
            <Pressable accessibilityRole="button" accessibilityLabel="Cancel list creation" onPress={close} disabled={create.isPending}
              style={{ width:44,height:44,alignItems:'center',justifyContent:'center' }}><X color="#B8B8C0" size={20} /></Pressable>
          </View>
          <Text style={{ color:'#B8B8C0',fontFamily:'NataSans-Regular',fontSize:13 }}>Give your list a name. You can save repositories to it anytime.</Text>
          <TextInput autoFocus accessibilityLabel="List name" placeholder="List name" placeholderTextColor="#77767C" value={name}
            editable={!create.isPending} onChangeText={value => { setName(value); setError(''); }} onSubmitEditing={submit} returnKeyType="done"
            style={{ minHeight:48,borderWidth:1,borderColor:'#3A3A3D',borderRadius:12,paddingHorizontal:14,backgroundColor:'#242426',color:'#F7F7F8',fontFamily:'NataSans-Regular',fontSize:15 }} />
          {error ? <Text accessibilityRole="alert" style={{ color:'#FF6878',fontFamily:'NataSans-Regular',fontSize:13 }}>{error}</Text> : null}
          <Pressable accessibilityRole="button" accessibilityLabel="Create list" disabled={!name.trim() || create.isPending}
            accessibilityState={{ disabled:!name.trim() || create.isPending,busy:create.isPending }} onPress={submit}
            style={{ minHeight:48,borderRadius:12,backgroundColor:'#63E08A',alignItems:'center',justifyContent:'center',opacity:!name.trim() || create.isPending ? .5 : 1 }}>
            {create.isPending ? <ActivityIndicator color="#071009" /> : <Text style={{ color:'#071009',fontFamily:'NataSans-Bold',fontSize:15 }}>Create</Text>}
          </Pressable>
        </ScrollView>
      </View>
    </KeyboardSurface>
  </Modal>;
}
