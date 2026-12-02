import type { ComponentProps } from 'react';
import type { PanelSelection } from '../../features/missions/model';
import { RemoteLink } from '../navigation';
import { searchOf } from '../panel-address';
import { useNarrowScreen } from '../use-narrow-screen';

/**
 * A link that opens a panel of the Mission by setting it in the address. On a phone it adds a
 * history entry, so "back" closes the panel; on a wide screen it replaces the entry, so "back"
 * leaves the Mission instead of walking through every panel looked at.
 */
export function PanelLink({
  missionId,
  selection,
  ...props
}: { missionId: string; selection: PanelSelection } & Omit<ComponentProps<'a'>, 'href' | 'ref'>) {
  const narrow = useNarrowScreen();
  return (
    <RemoteLink
      to="/missions/$missionId"
      params={{ missionId }}
      search={searchOf(selection)}
      replace={!narrow}
      {...props}
    />
  );
}
