import { defineNavigationMenuItem, NavigationMenuItemType } from 'twenty-sdk/define';
import { uid } from './ids';

export default defineNavigationMenuItem({
  universalIdentifier: uid(73),
  type: NavigationMenuItemType.VIEW,
  position: 0,
  name: 'Company roadmap',
  icon: 'IconLayoutKanban',
  viewUniversalIdentifier: uid(72),
});
