import './onboarding.css';

import type { Session } from '@supabase/supabase-js';
import { ArrowLeft, CalendarDays, Check, Link2, Loader2, Lock, MessagesSquare, NotebookPen, Plus, ShieldCheck, Users, X } from 'lucide-react';
import { type FormEvent, type ReactNode, useCallback, useEffect, useRef, useState } from 'react';

import { Button } from '@/components/Button';
import { AppleLogo, GitHubLogo, GoogleLogo, MicrosoftLogo } from '@/components/ProviderLogos';
import { TentIcon, TentMark, TentTile } from '@/components/TentMark';
import {
  cleanUsername,
  createTeam,
  inviteCode,
  invitePreview,
  type InvitePreview,
  joinTeam,
  myProfile,
  saveProfile,
  teamCount,
  USERNAME,
  knownFree,
  usernameFree,
} from '@/lib/account';
import { MOD } from '@/lib/platform';
import { loadPrefs, savePrefs } from '@/lib/prefs';
import { isConfigured, onBrowserSignIn, plain, type Provider, PROVIDER_NAME, sendEmailCode, signInWithProvider, signOut, verifyEmailCode } from '@/lib/supabase';

type Step = 'email' | 'code' | 'browser' | 'name' | 'username' | 'team' | 'teamNew' | 'teamJoin' | 'ai' | 'keys' | 'done';
type Group = 'signin' | 'you' | 'team' | 'ai' | 'keys';

const GROUP: Partial<Record<Step, Group>> = {
  email: 'signin',
  code: 'signin',
  browser: 'signin',
  name: 'you',
  username: 'you',
  team: 'team',
  teamNew: 'team',
  teamJoin: 'team',
  ai: 'ai',
  keys: 'keys',
};
/** How far into its group each screen is, for the progress bar. */
const PART: Partial<Record<Step, number>> = { email: 0.4, code: 0.8, browser: 0.8, name: 0.4, username: 0.8, team: 0.4, teamNew: 0.8, teamJoin: 0.8, ai: 0.6, keys: 0.6 };
const ALL_GROUPS: Group[] = ['signin', 'you', 'team', 'ai', 'keys'];

const PROVIDERS: { id: Provider; logo: ReactNode }[] = [
  { id: 'google', logo: <GoogleLogo /> },
  { id: 'apple', logo: <AppleLogo /> },
  { id: 'azure', logo: <MicrosoftLogo /> },
  { id: 'github', logo: <GitHubLogo /> },
];

/** What the brand panel shows beside every sign-in and setup screen. */
const HIGHLIGHTS = [
  { icon: NotebookPen, title: 'Notes that write themselves', text: 'Tentey listens when a meeting starts and writes it up when it ends.' },
  { icon: CalendarDays, title: 'Find a time with anyone', text: 'See when you’re both free, never what anyone’s doing.' },
  { icon: MessagesSquare, title: 'Your team in one place', text: 'Chats, docs and notes, with agents you can call in.' },
];

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const RESEND_S = 30;

/** The same words the phone app shows before anything goes to the AI provider. */
const AI_POINTS = [
  { icon: TentIcon, text: <><b>Notes and answers.</b> Your recordings, notes and the messages you call an agent into go to xAI, our AI provider, to transcribe them and write notes, answers and replies.</> },
  { icon: ShieldCheck, text: <><b>Not used for training.</b> xAI doesn’t train on them, and audio is deleted once it’s transcribed.</> },
  { icon: Lock, text: <><b>Your call.</b> Change it any time in Account.</> },
];

const SHORTCUTS: [string, string][] = [
  ['Search everything', 'K'],
  ['Home', '1'],
  ['Chats', '2'],
  ['Docs', '3'],
  ['Notes', '4'],
  ['Ask', '5'],
  ['Schedule', '6'],
];

/**
 * First run, and after signing out: sign in with Google, Microsoft, GitHub or an emailed code, then only the setup screens this
 * person still needs. Someone who set up on their phone skips their name, username and team.
 */
export function Onboarding({ session, onDone }: { session: Session | null; onDone: () => void }) {
  const userId = session?.user.id ?? null;
  const [stack, setStack] = useState<Step[]>(['email']);
  const step = stack[stack.length - 1]!;
  const go = useCallback((s: Step) => setStack((st) => [...st, s]), []);
  const back = () => setStack((st) => (st.length > 1 ? st.slice(0, -1) : st));

  const [plan, setPlan] = useState<Step[] | null>(null);
  const [loadError, setLoadError] = useState('');
  const [tries, setTries] = useState(0);

  // Answers
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [username, setUsername] = useState('');
  const [teamChoice, setTeamChoice] = useState<'new' | 'join' | 'later' | null>(null);
  const [teamName, setTeamName] = useState('');
  const [invite, setInvite] = useState('');

  // Feedback
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [notice, setNotice] = useState('');
  useEffect(() => {
    setProblem('');
    setNotice('');
  }, [step]);

  // Signed out: start again from signing in.
  useEffect(() => {
    if (userId) return;
    setPlan(null);
    setStack((st) => (['email', 'code', 'browser'].includes(st[st.length - 1]!) ? st : ['email']));
  }, [userId]);

  // Signed in: work out which setup screens this person needs.
  useEffect(() => {
    if (!userId) return;
    let alive = true;
    setLoadError('');
    (async () => {
      const [profile, teams] = await Promise.all([myProfile(), teamCount()]);
      if (!alive) return;
      const prefs = loadPrefs(userId);
      const need: Step[] = [];
      if (!profile?.username) need.push('name', 'username');
      if (teams === 0) need.push('team');
      if (prefs.aiConsent === undefined) need.push('ai');
      if (!prefs.onboarded) need.push('keys');
      if (!need.length) return onDone();
      need.push('done');
      // Google, Microsoft and GitHub tell us a name (and GitHub a handle); suggest those.
      const meta = (session?.user.user_metadata ?? {}) as Record<string, unknown>;
      setName(profile?.name || String(meta.full_name || meta.name || ''));
      setUsername(cleanUsername(String(meta.user_name || meta.preferred_username || '') || (session?.user.email?.split('@')[0] ?? '')));
      setPlan(need);
      setStack([need[0]!]);
      setBusy(false);
    })().catch((e) => {
      if (!alive) return;
      setBusy(false);
      setLoadError(plain(e, 'Couldn’t load your account.'));
    });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, tries]);

  /** On to the next planned screen after this one's group. */
  const next = (from: Step) => {
    if (!plan) return;
    const g = GROUP[from];
    const after = plan.slice(plan.findIndex((s) => (GROUP[s] ?? s) === (g ?? from)) + 1).find((s) => (GROUP[s] ?? s) !== (g ?? from));
    if (after) go(after);
  };

  const run = async (work: () => Promise<void>, fallback?: string) => {
    setBusy(true);
    setProblem('');
    try {
      await work();
    } catch (e) {
      setProblem(plain(e, fallback));
    } finally {
      setBusy(false);
    }
  };

  // ----- sign in -----

  // Google, Microsoft or GitHub happens in the browser; it comes back here with a one-time code.
  const [provider, setProvider] = useState<Provider | null>(null);
  // Only the sign-in methods Supabase is set up for (Apple appears once it's set up for browsers).
  const [offered, setOffered] = useState<Provider[]>(['google', 'azure', 'github']);
  useEffect(() => {
    void window.tentey.auth
      .providers()
      .then((l) => l.length && setOffered(l as Provider[]))
      .catch(() => {});
  }, []);
  useEffect(
    () =>
      onBrowserSignIn((message) => {
        setProblem(message);
        setBusy(false);
      }),
    [],
  );
  const startProvider = (p: Provider) => {
    setProvider(p);
    void run(async () => {
      await signInWithProvider(p);
      setStack((st) => (st[st.length - 1] === 'browser' ? st : [...st, 'browser']));
    });
  };

  const [resendIn, setResendIn] = useState(0);
  useEffect(() => {
    if (resendIn <= 0) return;
    const t = setTimeout(() => setResendIn((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [resendIn]);

  const sendCode = () =>
    run(async () => {
      await sendEmailCode(email);
      setCode('');
      setResendIn(RESEND_S);
      if (step === 'code') setNotice('Sent. Check your email for the new code.');
      else go('code');
    });

  const verify = (value = code) => {
    if (value.length !== 6) return;
    setBusy(true);
    setProblem('');
    // Signing in moves on to setup by itself; the button keeps spinning until then.
    verifyEmailCode(email, value).catch((e) => {
      setBusy(false);
      setProblem(plain(e));
      setCode('');
    });
  };

  // ----- setup -----

  const [free, setFree] = useState<boolean | null>(null);
  const u = cleanUsername(username);
  const validU = USERNAME.test(u);
  useEffect(() => {
    setFree(knownFree(u) ?? null);
    if (!validU || step !== 'username' || knownFree(u) !== undefined) return;
    let alive = true;
    const t = setTimeout(() => {
      usernameFree(u)
        .then((f) => alive && setFree(f))
        .catch(() => alive && setFree(null));
    }, 300);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [u, validU, step]);

  const [preview, setPreview] = useState<InvitePreview | null>(null);
  const [looking, setLooking] = useState(false);
  const invCode = inviteCode(invite);
  useEffect(() => {
    setPreview(null);
    setProblem('');
    if (invCode.length < 4) return;
    let alive = true;
    setLooking(true);
    const t = setTimeout(() => {
      invitePreview(invCode)
        .then((p) => {
          if (!alive) return;
          setPreview(p);
          if (!p) setProblem('That invite didn’t work. Ask your teammate for a new link.');
        })
        .catch((e) => alive && setProblem(plain(e)))
        .finally(() => alive && setLooking(false));
    }, 400);
    return () => {
      alive = false;
      clearTimeout(t);
      setLooking(false);
    };
  }, [invCode]);

  const finish = () => {
    if (userId) savePrefs(userId, { onboarded: true });
    onDone();
  };

  // ----- what Continue does on each screen -----

  const ready: Record<Step, boolean> = {
    email: EMAIL.test(email.trim()) && isConfigured,
    code: code.length === 6,
    browser: !!provider,
    name: !!name.trim(),
    username: validU && free === true,
    team: !!teamChoice,
    teamNew: !!teamName.trim(),
    teamJoin: !!preview,
    ai: true,
    keys: true,
    done: true,
  };

  const primary = (): void => {
    if (busy || !ready[step]) return;
    switch (step) {
      case 'email':
        return void sendCode();
      case 'code':
        return verify();
      case 'browser':
        return provider ? startProvider(provider) : undefined;
      case 'name':
        return go('username');
      case 'username':
        return void run(async () => {
          await saveProfile(u, name);
          next('username');
        });
      case 'team':
        return teamChoice === 'new' ? go('teamNew') : teamChoice === 'join' ? go('teamJoin') : next('team');
      case 'teamNew':
        return void run(async () => {
          await createTeam(teamName);
          next('teamNew');
        });
      case 'teamJoin':
        return void run(async () => {
          await joinTeam(invCode);
          next('teamJoin');
        });
      case 'ai':
        if (userId) savePrefs(userId, { aiConsent: true });
        return next('ai');
      case 'keys':
        return next('keys');
      case 'done':
        return finish();
    }
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    primary();
  };

  // Escape goes back, like the Back button.
  const canBack = stack.length > 1 && step !== 'done' && !busy;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && canBack && back();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // ----- progress -----

  const groups = plan ? (['signin', ...ALL_GROUPS.filter((g) => plan.some((s) => GROUP[s] === g))] as Group[]) : ALL_GROUPS;
  const g = GROUP[step];
  const at = g ? groups.indexOf(g) : step === 'done' ? groups.length : -1;

  // ----- screens -----

  const signedIn = !!userId;
  const waiting = signedIn && !plan && step !== 'code';

  const labels: Partial<Record<Step, string>> = {
    email: 'Continue',
    code: 'Continue',
    browser: 'Open the browser again',
    name: 'Continue',
    username: 'Continue',
    team: 'Continue',
    teamNew: 'Create team',
    teamJoin: preview ? `Join ${preview.name}` : 'Join team',
    ai: 'Allow',
    keys: 'Continue',
    done: 'Open Tentey',
  };

  let screen: ReactNode;
  switch (step) {
    case 'email':
      screen = (
        <Screen title="Sign in to Tentey" lede="The same account as Tentey on your iPhone, however you signed in there. New here? This makes one.">
          {isConfigured ? (
            <>
              <div className="providers">
                {PROVIDERS.filter((p) => offered.includes(p.id)).map(({ id, logo }) => (
                  <button key={id} type="button" className="provider" disabled={busy} onClick={() => startProvider(id)}>
                    {busy && provider === id ? <Loader2 size={18} className="spin" /> : logo}
                    <span>Continue with {PROVIDER_NAME[id]}</span>
                  </button>
                ))}
              </div>
              <div className="or">
                <span>or use your email</span>
              </div>
              <label className="field">
                <span className="sr-only">Email</span>
                <input
                  className="input"
                  type="email"
                  placeholder="you@company.com"
                  autoComplete="email"
                  spellCheck={false}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  disabled={busy}
                />
              </label>
            </>
          ) : (
            <p className="ob-lede">This build has no Supabase settings. Add them to desktop/.env and start it again.</p>
          )}
        </Screen>
      );
      break;
    case 'browser':
      screen = (
        <Screen
          title="Finish in your browser"
          lede={
            <>
              Sign in with <b>{provider ? PROVIDER_NAME[provider] : 'your account'}</b> in the browser window that just opened. Tentey carries on by itself when you’re done.
            </>
          }
        />
      );
      break;
    case 'code':
      screen = (
        <Screen
          title="Check your email"
          lede={
            <>
              Enter the six-digit code we sent to <b>{email.trim().toLowerCase()}</b>.
            </>
          }
        >
          <CodeInput value={code} bad={!!problem} disabled={busy} onChange={(v) => (setCode(v), setProblem(''), v.length === 6 && verify(v))} />
          <div className="code-under">
            <Button kind="quiet" disabled={busy || resendIn > 0} onClick={() => void sendCode()}>
              {resendIn > 0 ? `Send a new code in ${resendIn}s` : 'Send a new code'}
            </Button>
          </div>
        </Screen>
      );
      break;
    case 'name':
      screen = (
        <Screen title="What’s your name?" lede="This is how teammates see you in chats, docs and notes.">
          <label className="field">
            <span>Full name</span>
            <input className="input" placeholder="Your name" autoFocus autoComplete="name" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
          </label>
        </Screen>
      );
      break;
    case 'username': {
      const hint = !u
        ? '3 to 20 letters, numbers, dots or underscores.'
        : !validU
          ? 'Use 3 to 20 letters, numbers, dots or underscores.'
          : free === null
            ? 'Checking…'
            : free
              ? `@${u} is yours.`
              : `@${u} is taken. Try another.`;
      screen = (
        <Screen title="Pick a username" lede="Teammates find and mention you by it. It’s the same on your phone.">
          <label className="field">
            <span>Username</span>
            <div className="input-wrap">
              <span className="at">@</span>
              <input
                className={`input ${validU && free === false ? 'bad' : ''}`}
                placeholder="username"
                autoFocus
                spellCheck={false}
                maxLength={21}
                value={username}
                onChange={(e) => setUsername(cleanUsername(e.target.value))}
              />
              <span className="status">{validU && (free === null ? <Loader2 size={16} className="spin" /> : free ? <Check size={17} color="#111110" /> : <X size={17} color="#c5221f" />)}</span>
            </div>
          </label>
          <p className={`hint ${validU && free === false ? 'bad' : ''}`}>{hint}</p>
        </Screen>
      );
      break;
    }
    case 'team':
      screen = (
        <Screen title="Bring your team in" lede="Chats, docs and notes live in a team. You can always do this later.">
          <div className="choices" role="radiogroup">
            <Choice on={teamChoice === 'new'} i={0} icon={<Plus size={20} />} title="Start a new team" detail="Name it, then invite people." onPick={() => setTeamChoice('new')} />
            <Choice on={teamChoice === 'join'} i={1} icon={<Link2 size={20} />} title="Join a team" detail="Use an invite link a teammate sent you." onPick={() => setTeamChoice('join')} />
            <Choice on={teamChoice === 'later'} i={2} icon={<ArrowLeft size={20} style={{ transform: 'rotate(180deg)' }} />} title="Not now" detail="Look around first." onPick={() => setTeamChoice('later')} />
          </div>
        </Screen>
      );
      break;
    case 'teamNew':
      screen = (
        <Screen title="Name your team" lede="Use your company’s or group’s name. You can invite people once it’s made.">
          <label className="field">
            <span>Team name</span>
            <input className="input" placeholder="Acme sales" autoFocus maxLength={60} value={teamName} onChange={(e) => setTeamName(e.target.value)} disabled={busy} />
          </label>
        </Screen>
      );
      break;
    case 'teamJoin':
      screen = (
        <Screen title="Join a team" lede="Paste the invite link a teammate sent you, or just its code.">
          <label className="field">
            <span>Invite link</span>
            <input className="input" placeholder="tentey.com/join/…" autoFocus spellCheck={false} value={invite} onChange={(e) => setInvite(e.target.value)} disabled={busy} />
          </label>
          {preview ? (
            <div className="invite">
              <span className="tile ink">
                <Users size={18} />
              </span>
              <div>
                <b>{preview.name}</b>
                <span>
                  {preview.members} {preview.members === 1 ? 'person' : 'people'}
                </span>
              </div>
            </div>
          ) : (
            <p className="hint">{looking ? 'Looking up the invite…' : 'Teammates find the link in their team’s settings.'}</p>
          )}
        </Screen>
      );
      break;
    case 'ai':
      screen = (
        <Screen title="Use Tentey’s AI?" lede="It writes notes from your meetings and answers questions about your team’s work.">
          <ul className="points">
            {AI_POINTS.map(({ icon: Icon, text }, i) => (
              <li key={i}>
                <Icon size={18} strokeWidth={1.75} />
                <span>{text}</span>
              </li>
            ))}
          </ul>
        </Screen>
      );
      break;
    case 'keys':
      screen = (
        <Screen title="Made for the keyboard" lede="Everything in Tentey is a shortcut away.">
          <div className="keys">
            {SHORTCUTS.map(([label, key]) => (
              <div key={label}>
                <span>{label}</span>
                <kbd className="kbd">{MOD}</kbd>
                <kbd className="kbd">{key}</kbd>
              </div>
            ))}
          </div>
        </Screen>
      );
      break;
    case 'done':
      screen = (
        <Screen
          title={name.trim() ? `You’re all set, ${name.trim().split(/\s+/)[0]}` : 'You’re all set'}
          lede="Tentey is ready. Everything you set up is on your phone too."
        />
      );
      break;
  }

  return (
    <div className="ob">
      <Brand />
      <form className="ob-main" onSubmit={submit} noValidate>
      <header className="ob-top drag">
        <button type="button" className={`ob-back ${canBack ? '' : 'off'}`} onClick={back} tabIndex={canBack ? 0 : -1} aria-hidden={!canBack}>
          <ArrowLeft size={16} /> Back
        </button>
        {at >= 0 && (
          <div className="ob-progress" aria-label={`Step ${Math.min(at + 1, groups.length)} of ${groups.length}`}>
            {groups.map((grp, i) => (
              <i key={grp} className={i === at ? 'now' : ''} style={{ ['--p' as string]: i < at ? 1 : i === at ? (PART[step] ?? 0.5) : 0 }} />
            ))}
          </div>
        )}
      </header>

      <main className="ob-body">
        {waiting ? (
          loadError ? (
            <div className="ob-screen">
              <h1>Something’s not right</h1>
              <p className="ob-lede">{loadError}</p>
            </div>
          ) : (
            <Loader2 size={22} className="spin ob-wait" />
          )
        ) : (
          <div className="ob-screen" key={step}>
            {screen}
          </div>
        )}
      </main>

      <footer className="ob-foot">
        {waiting ? (
          loadError && (
            <>
              <Button kind="primary" size="lg" onClick={() => setTries((n) => n + 1)}>
                Try again
              </Button>
              <Button kind="quiet" onClick={() => void signOut()}>
                Sign out
              </Button>
            </>
          )
        ) : (
          <>
            <p className={`ob-problem ${problem || notice ? 'on' : ''} ${!problem && notice ? 'calm' : ''}`} role={problem ? 'alert' : 'status'}>
              {problem || notice || ' '}
            </p>
            <Button type="submit" kind="primary" size="lg" busy={busy} disabled={!ready[step]}>
              {labels[step]}
            </Button>
            {step === 'ai' ? (
              <Button
                kind="quiet"
                disabled={busy}
                onClick={() => {
                  if (userId) savePrefs(userId, { aiConsent: false });
                  next('ai');
                }}
              >
                Don’t allow
              </Button>
            ) : (
              <span style={{ height: 36 }} />
            )}
          </>
        )}
      </footer>
      </form>
    </div>
  );
}

/** The left half: Tentey's mark, its promise and what it does, the same on every screen. */
function Brand() {
  return (
    <aside className="ob-brand" aria-hidden>
      <div className="ob-brand-top drag">
        <TentTile size={30} />
        <b>Tentey</b>
      </div>
      <div className="ob-brand-mid">
        <h2>
          Every meeting,
          <br />
          under one tent.
        </h2>
        <ul>
          {HIGHLIGHTS.map(({ icon: Icon, title, text }, i) => (
            <li key={title} style={{ animationDelay: `${0.18 + i * 0.07}s` }}>
              <span className="ob-brand-icon">
                <Icon size={17} strokeWidth={1.8} />
              </span>
              <span>
                <b>{title}</b>
                <span>{text}</span>
              </span>
            </li>
          ))}
        </ul>
      </div>
      <p className="ob-brand-foot">One account for Tentey on your iPhone and your computer. Free and open source.</p>
      <span className="ob-brand-watermark">
        <TentMark size={420} color="currentColor" />
      </span>
    </aside>
  );
}

function Screen({ title, lede, children }: { title: string; lede?: ReactNode; children?: ReactNode }) {
  return (
    <>
      <h1>{title}</h1>
      {lede && <p className="ob-lede">{lede}</p>}
      {children && <div className="ob-content">{children}</div>}
    </>
  );
}

function Choice({ on, i, icon, title, detail, onPick }: { on: boolean; i: number; icon: ReactNode; title: string; detail: string; onPick: () => void }) {
  return (
    <button type="button" role="radio" aria-checked={on} className={`choice ${on ? 'on' : ''}`} style={{ animationDelay: `${0.06 + i * 0.05}s` }} onClick={onPick}>
      <span className="tile">{icon}</span>
      <span className="text">
        <b>{title}</b>
        <span>{detail}</span>
      </span>
      <span className="tick">
        <Check size={14} strokeWidth={3} />
      </span>
    </button>
  );
}

/** Six boxes over one real input, so typing, pasting and one-time-code autofill all just work. */
function CodeInput({ value, bad, disabled, onChange }: { value: string; bad: boolean; disabled: boolean; onChange: (v: string) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  const [focused, setFocused] = useState(true);
  useEffect(() => {
    if (!disabled) ref.current?.focus();
  }, [disabled]);
  return (
    <div className={`code ${bad ? 'bad' : ''} ${focused ? 'focused' : ''}`}>
      {Array.from({ length: 6 }, (_, i) => (
        <span key={i} className={`box ${i === Math.min(value.length, 5) ? 'now' : ''}`}>
          {value[i] ?? ''}
        </span>
      ))}
      <input
        ref={ref}
        aria-label="Six-digit code"
        inputMode="numeric"
        autoComplete="one-time-code"
        autoFocus
        maxLength={6}
        value={value}
        disabled={disabled}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onChange={(e) => onChange(e.target.value.replace(/\D/g, '').slice(0, 6))}
      />
    </div>
  );
}
