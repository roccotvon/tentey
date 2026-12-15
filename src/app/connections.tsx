import { ConnectAccounts } from '@/components/accounts/ConnectAccounts';
import { Group, PageHeader, SheetScreen } from '@/components/ui';

/** Google, Microsoft and the iPhone's calendars in one place, opened from Home. Settings shows the same list. */
export default function Connections() {
  return (
    <SheetScreen gap={24}>
      <PageHeader close title="Calendar and email" />
      <Group footer="Tentey shows your meetings, adds or moves events when you ask, and sends follow-ups from your address. It can never read your inbox. Sign-ins stay on this phone.">
        <ConnectAccounts bare />
      </Group>
    </SheetScreen>
  );
}
