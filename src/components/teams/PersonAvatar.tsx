import type { Profile } from '@/services/social';

import { TeamAvatar } from './TeamAvatar';

/**
 * A person's picture, or their initials when they have none (or the database has no pictures yet).
 * `name` is what to show while their profile is still loading.
 */
export function PersonAvatar({ person, name, size = 40 }: { person?: Pick<Profile, 'name' | 'username' | 'photo'> | null; name?: string; size?: number }) {
  return <TeamAvatar name={person?.name || person?.username || name || '?'} photo={person?.photo} size={size} />;
}
