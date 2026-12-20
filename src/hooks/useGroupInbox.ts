import { useSyncExternalStore } from 'react';
import { communityApi } from '../services/communityApi';
import { createGroupInbox } from '../lib/groupInbox';

/** La boîte des groupes de l'appli (lib/groupInbox) : une seule, partagée par tous les écrans. */
export const groupInbox = createGroupInbox({ myGroups: communityApi.myGroups, mute: communityApi.mute });

export const useGroupInbox = () => useSyncExternalStore(groupInbox.subscribe, groupInbox.getState);
