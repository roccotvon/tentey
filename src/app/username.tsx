import { router } from 'expo-router';

import { ProfileForm } from '@/components/account/ProfileForm';
import { PageHeader, SheetScreen } from '@/components/ui';

/** Choose (or change) your @username and the name teammates see. */
export default function Username() {
  return (
    <SheetScreen gap={22}>
      <PageHeader close title="Your profile" sub="Teammates find and add you by your @username." />
      <ProfileForm onSaved={() => router.back()} />
    </SheetScreen>
  );
}
