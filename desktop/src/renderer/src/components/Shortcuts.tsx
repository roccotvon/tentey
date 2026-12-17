import { X } from 'lucide-react';
import { useEffect, useRef } from 'react';

import { APP_KEYS, keyText } from '@/lib/commands';

/** Every keyboard shortcut in Docs, for the open kind of doc. Ctrl+/ opens it. */

type Group = { title: string; items: [string, string][] };

const TEXT: Group = {
  title: 'Text',
  items: [
    ['Bold', 'Mod+B'],
    ['Italic', 'Mod+I'],
    ['Underline', 'Mod+U'],
  ],
};

const SHEET: Group[] = [
  { ...TEXT, items: [...TEXT.items, ['Strikethrough', 'Mod+5']] },
  {
    title: 'Number formats',
    items: [
      ['Currency', 'Mod+Shift+$'],
      ['Percent', 'Mod+Shift+%'],
      ['Date', 'Mod+Shift+#'],
      ['Time', 'Mod+Shift+@'],
      ['Number', 'Mod+Shift+!'],
      ['Automatic', 'Mod+Shift+~'],
    ],
  },
  {
    title: 'Editing',
    items: [
      ['Edit the cell', 'F2'],
      ['Enter and move down / up', 'Enter / Shift+Enter'],
      ['Enter and move right / left', 'Tab / Shift+Tab'],
      ['Cancel editing', 'Esc'],
      ['Accept a suggested function', 'Tab'],
      ['Cycle $ in a reference', 'F4'],
      ['Add up the cells above', 'Alt+='],
      ["Today's date / the time", 'Mod+; / Mod+Shift+;'],
      ['Clear the cells', 'Delete'],
    ],
  },
  {
    title: 'Copy and fill',
    items: [
      ['Cut, copy, paste', 'Mod+X, C, V'],
      ['Fill down / right', 'Mod+D / Mod+R'],
      ['Undo / redo', 'Mod+Z / Mod+Y'],
    ],
  },
  {
    title: 'Moving and selecting',
    items: [
      ['Jump to the edge of the data', 'Mod+Arrow'],
      ['Extend the selection', 'Shift+Arrow'],
      ['First cell / last used cell', 'Mod+Home / Mod+End'],
      ['Select the column / row', 'Mod+Space / Shift+Space'],
      ['Select all', 'Mod+A'],
      ['Insert / delete rows', 'Mod+Shift+= / Mod+-'],
      ['Right-click menu', 'Shift+F10'],
      ['Find / replace', 'Mod+F / Mod+H'],
    ],
  },
];

const PAGE: Group[] = [
  {
    ...TEXT,
    items: [...TEXT.items, ['Strikethrough', 'Mod+Shift+X'], ['Code', 'Mod+E'], ['Link', 'Mod+K'], ['Open a link', 'Mod+Click']],
  },
  {
    title: 'Blocks',
    items: [
      ['All blocks, and Ask Tentey', '/'],
      ['Text', 'Mod+Alt+0'],
      ['Heading 1, 2, 3', 'Mod+Alt+1, 2, 3'],
      ['To-do', 'Mod+Alt+4'],
      ['Bulleted / numbered list', 'Mod+Alt+5 / 6'],
      ['Tick a to-do', 'Mod+Enter'],
      ['Indent / outdent', 'Tab / Shift+Tab'],
      ['Move the block up / down', 'Mod+Shift+Up / Down'],
      ['Duplicate the block', 'Mod+Shift+D'],
      ['Undo / redo', 'Mod+Z / Mod+Y'],
    ],
  },
  {
    title: 'Type it',
    items: [
      ['Heading 1, 2, 3', '# / ## / ###'],
      ['Bulleted list', '- '],
      ['Numbered list', '1. '],
      ['To-do', '[] '],
      ['Quote', '> '],
      ['Bold, italic', '**text**, *text*'],
      ['Strikethrough, code', '~~text~~, `text`'],
    ],
  },
  {
    title: 'Tables',
    items: [
      ['Next / previous cell', 'Tab / Shift+Tab'],
      ['Cell below (adds a row at the end)', 'Enter'],
      ['Row or column menu', 'Right-click'],
    ],
  },
];

const ANY: Group = {
  title: 'Docs',
  items: [
    ['Ask Tentey to write', 'Mod+J'],
    ['Show or hide the list', 'Mod+\\'],
    ['These shortcuts', 'Mod+/'],
  ],
};

const APP: Group = { title: 'Everywhere', items: APP_KEYS };

/** The shortcuts sheet: a doc's own keys first in Docs, then the ones that work everywhere. */
export function Shortcuts({ kind, onClose }: { kind: 'page' | 'sheet' | 'app' | null; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    const away = (e: MouseEvent) => {
      const t = e.target as HTMLElement;
      if (!box.current?.contains(t) && !t.closest('.docs-keys-btn, .palette')) onClose();
    };
    window.addEventListener('keydown', esc);
    window.addEventListener('mousedown', away);
    return () => {
      window.removeEventListener('keydown', esc);
      window.removeEventListener('mousedown', away);
    };
  }, [onClose]);
  const groups = kind === 'app' ? [APP] : [...(kind === 'sheet' ? SHEET : kind === 'page' ? PAGE : []), ANY, APP];
  return (
    <div className="keys-pop" ref={box} role="dialog" aria-label="Keyboard shortcuts">
      <header>
        <b>{kind === 'sheet' ? 'Sheet shortcuts' : kind === 'page' ? 'Page shortcuts' : 'Shortcuts'}</b>
        <button type="button" className="sh-btn" onClick={onClose} aria-label="Close">
          <X size={15} strokeWidth={1.9} />
        </button>
      </header>
      <div className="keys-cols">
        {groups.map((g) => (
          <section key={g.title}>
            <h4>{g.title}</h4>
            {g.items.map(([what, keys]) => (
              <p key={what}>
                <span>{what}</span>
                <kbd>{keyText(keys)}</kbd>
              </p>
            ))}
          </section>
        ))}
      </div>
    </div>
  );
}
