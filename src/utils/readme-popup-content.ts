import { Parser } from 'htmlparser2';

// Split only at complete top-level elements. Keep tables, lists, links and
// embedded HTML intact and preserve the original markup between boundaries.
function documentSections(html: string): string[] {
  if (html.length < 12_000) return [html];
  const sections: string[] = [];
  let start = 0;
  let depth = 0;
  const parser = new Parser({
    onopentag() { depth++; },
    onclosetag(_name, implied) {
      depth--;
      if (depth !== 0 || implied || parser.endIndex + 1 - start < 3_000) return;
      sections.push(html.slice(start, parser.endIndex + 1));
      start = parser.endIndex + 1;
    },
  }, { decodeEntities: false });
  parser.end(html);
  if (start < html.length) sections.push(html.slice(start));
  return sections;
}

export type ReadmePopupBlock = { kind: 'html'; content: string } | { kind: 'video'; url: string } | { kind: 'image'; url: string; alt: string };

/** Preserve the complete digest; source demos sit between sections, not inside AI prose. */
export function readmePopupBlocks(html: string, videos: readonly string[], summary: boolean, images: readonly {url:string;alt:string}[] = []): ReadmePopupBlock[] {
  const sections = summary ? html.split(/(?=<h[1-3]\b)/i).filter(Boolean) : documentSections(html);
  const clips = [...new Set(videos)].slice(0, 3);
  const pictures = summary ? images.filter((item,index)=>images.findIndex(other=>other.url===item.url)===index).slice(0,3) : [];
  const media: ReadmePopupBlock[]=[];
  for(let i=0;i<Math.max(clips.length,pictures.length);i++){
    if(pictures[i])media.push({kind:'image',...pictures[i]});
    if(clips[i])media.push({kind:'video',url:clips[i]});
  }
  const blocks: ReadmePopupBlock[] = [];
  sections.forEach((content, index) => {
    blocks.push({ kind: 'html', content });
    if (summary && media[index]) blocks.push(media[index]);
  });
  for (const item of media.slice(summary ? sections.length : 0)) blocks.push(item);
  return blocks;
}
