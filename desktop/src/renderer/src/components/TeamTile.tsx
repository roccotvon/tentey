import type { Team } from '@/lib/teams';

/** A team's picture, or its first letter on black: the same tile everywhere a team shows. */
export function TeamTile({ team, size, className = 'team-mono' }: { team: Pick<Team, 'name' | 'photo'>; size?: number; className?: string }) {
  const style = size ? { width: size, height: size, fontSize: Math.round(size * 0.42) } : undefined;
  return (
    <span className={`${className} ${team.photo ? 'has-photo' : ''}`} style={style}>
      {team.photo ? <img src={team.photo} alt="" draggable={false} /> : (team.name.trim()[0]?.toUpperCase() ?? '?')}
    </span>
  );
}
