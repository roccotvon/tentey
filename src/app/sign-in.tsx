import { router } from 'expo-router';

import { SignInForm } from '@/components/account/SignInForm';
import { PageHeader, SheetScreen } from '@/components/ui';

/** Sign in from inside the app (an invite link, after signing out). First launch uses the signup wall instead. */
export default function SignIn() {
  return (
    <SheetScreen gap={24}>
      <PageHeader close title="" />
      <SignInForm
        title="Sign in to Tentey"
        sub="Your notes sync to your account, and your teams can find you by @username."
        onSignedIn={(hasUsername) => (hasUsername ? router.back() : router.replace('/username'))}
      />
    </SheetScreen>
  );
}
