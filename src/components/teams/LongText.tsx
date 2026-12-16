import { useState } from 'react';
import { Pressable, View } from 'react-native';

import { Rich } from '@/components/notes/Rich';
import { T } from '@/components/ui';

/** Past this, a message folds to its first lines with "Show more" (a doc sent from Tentey for desktop, say). */
const LONG_CHARS = 600;
const LONG_LINES = 14;
const FOLDED_LINES = 10;

/**
 * A message's text. A doc sent from the desktop arrives as its title, a blank line, then the doc:
 * the title shows as a heading and the rest folds until "Show more". Docs open only on desktop;
 * here they read as text.
 */
export function LongText({ body, rich = false }: { body: string; rich?: boolean }) {
  const [open, setOpen] = useState(false);
  const lines = body.split('\n');
  const long = body.length > LONG_CHARS || lines.length > LONG_LINES;
  // "Title\n\nBody…": a short first line, then a blank one.
  const titled = long && lines.length > 2 && lines[0].trim().length > 0 && lines[0].length <= 90 && lines[1].trim() === '';
  const title = titled ? lines[0].replace(/^#+\s*|\*\*/g, '').trim() : null;
  const rest = titled ? lines.slice(2).join('\n') : body;
  const fold = long && !open ? FOLDED_LINES : undefined;

  return (
    <View style={{ gap: 6 }}>
      {title ? (
        <T variant="headline" selectable>
          {title}
        </T>
      ) : null}
      {rich ? (
        <Rich text={rest} variant="callout" numberOfLines={fold} />
      ) : (
        <T variant="callout" numberOfLines={fold}>
          {rest}
        </T>
      )}
      {long ? (
        <Pressable onPress={() => setOpen((o) => !o)} hitSlop={10} accessibilityRole="button">
          <T variant="footnote" weight="600">
            {open ? 'Show less' : 'Show more'}
          </T>
        </Pressable>
      ) : null}
    </View>
  );
}
