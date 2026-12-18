import { router } from 'expo-router';

import { ProfileForm } from '@/components/account/ProfileForm';
import { ProfilePhoto } from '@/components/account/ProfilePhoto';
import { PageHeader, SheetScreen } from '@/components/ui';

/** Choose (or change) your picture, your @username and the name teammates see. */
export default function Username() {
  return (
    <SheetScreen gap={22}>
      <PageHeader close title="Your profile" sub="Teammates find and add you by your @username." />
      <ProfilePhoto />
      <ProfileForm onSaved={() => router.back()} />
    </SheetScreen>
  );
}
