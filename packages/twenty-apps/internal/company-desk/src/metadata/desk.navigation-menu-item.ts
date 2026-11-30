import { defineNavigationMenuItem, NavigationMenuItemType } from 'twenty-sdk/define';
import { uid } from './ids';

export default defineNavigationMenuItem({
  universalIdentifier: uid(41),
  type: NavigationMenuItemType.VIEW,
  position: 1,
  name: 'Roadmap by project',
  icon: 'IconMap',
  viewUniversalIdentifier: uid(40),
});
