import type { Lang } from './cards';
import { renderMarkdown } from './primer';

const GROUP_HEADING = /^## (.+?)\s*\{#([a-z0-9-]+)\}\s*$/;
const MODE_HEADING = /^### (.+?)\s*$/;
const META_LINE = /^\*([^*]+)\*$/;

export type GuideMode = { title: string; meta: string[]; html: string };
export type GuideGroup = { id: string; title: string; intro: string; modes: GuideMode[] };

/** Guide Markdown → text before the first group, then one group per `## Title {#id}` heading with
 * its own text and one mode per `### Title`. A mode's first line `*a · b*` becomes its meta chips. */
export function parseGuide(md: string, lang: Lang, file: string): { intro: string; groups: GuideGroup[] } {
  const intro: string[] = [];
  const groups: { id: string; title: string; intro: string[]; modes: { title: string; lines: string[] }[] }[] = [];
  for (const line of md.split('\n')) {
    const group = line.match(GROUP_HEADING);
    const mode = line.match(MODE_HEADING);
    const current = groups.at(-1);
    if (group) {
      groups.push({ id: group[2], title: group[1], intro: [], modes: [] });
    } else if (/^## /.test(line)) {
      throw new Error(`Guide heading without an {#id} in ${file}: ${line}`);
    } else if (mode) {
      if (!current) throw new Error(`Guide mode before any group in ${file}: ${line}`);
      current.modes.push({ title: mode[1], lines: [] });
    } else if (current?.modes.length) {
      current.modes.at(-1)!.lines.push(line);
    } else {
      (current ? current.intro : intro).push(line);
    }
  }
  return {
    intro: renderMarkdown(intro.join('\n'), lang, file),
    groups: groups.map((group) => ({
      id: group.id,
      title: group.title,
      intro: renderMarkdown(group.intro.join('\n'), lang, file),
      modes: group.modes.map((mode) => {
        const body = mode.lines.join('\n').trim();
        const meta = body.split('\n')[0].trim().match(META_LINE);
        return {
          title: mode.title,
          meta: meta ? meta[1].split('·').map((item) => item.trim()) : [],
          html: renderMarkdown(meta ? body.slice(body.indexOf('\n') + 1) : body, lang, file),
        };
      }),
    })),
  };
}
