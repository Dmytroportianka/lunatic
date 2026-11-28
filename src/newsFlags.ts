import { z } from 'zod'

/**
 * News disqualifier flags: deterministic keyword/regex classes over
 * headline TEXT, versioned here. A flag is a fact ("this headline
 * contains a guidance-cut pattern"), never a sentiment score and
 * never a verdict. The agent must quote the triggering headline.
 */
export const NEWS_FLAG_CLASSES = [
  'GUIDANCE_CUT',
  'INVESTIGATION',
  'OFFERING_OR_DILUTION',
  'RESTRUCTURING',
  'BANKRUPTCY_OR_DEFAULT',
  'ACCOUNTING',
] as const
export type NewsFlagClass = (typeof NEWS_FLAG_CLASSES)[number]

export const NEWS_FLAG_PATTERNS_VERSION = '2026-11-28.1'

const PATTERNS: Record<NewsFlagClass, RegExp[]> = {
  GUIDANCE_CUT: [
    /\bcuts?\b[^.]{0,40}\bguidance\b/i,
    /\blowers?\b[^.]{0,40}\b(guidance|outlook|forecast)\b/i,
    /\breduces?\b[^.]{0,40}\b(outlook|forecast|guidance)\b/i,
    /\bwithdraws?\b[^.]{0,40}\bguidance\b/i,
    /\bguides?\s+down\b/i,
  ],
  INVESTIGATION: [
    /\bsec\b[^.]{0,30}\b(investigat|probe|subpoena)/i,
    /\bdoj\b[^.]{0,30}\b(investigat|probe)/i,
    /\b(investigation|investigating|probe|subpoena)\b[^.]{0,40}\b(sec|doj|regulator|federal)\b/i,
    /\bregulatory\s+(investigation|probe)\b/i,
  ],
  OFFERING_OR_DILUTION: [
    /\b(public|secondary|stock|share|equity)\s+offering\b/i,
    /\bat-the-market\b[^.]{0,20}\boffering\b/i,
    /\bconvertible\s+notes?\s+offering\b/i,
    /\bprices?\b[^.]{0,30}\boffering\b/i,
    /\bdilut(ion|ive|es|ed)\b/i,
  ],
  RESTRUCTURING: [
    /\brestructuring\b/i,
    /\blayoffs?\b/i,
    /\bworkforce\s+reduction\b/i,
    /\bjob\s+cuts?\b/i,
    /\bplant\s+closure\b/i,
    /\bexiting\b[^.]{0,30}\bbusiness\b/i,
  ],
  BANKRUPTCY_OR_DEFAULT: [
    /\bbankruptcy\b/i,
    /\bchapter\s+11\b/i,
    /\bdebt\s+default\b/i,
    /\bdefaults?\s+on\b[^.]{0,30}\b(debt|loan|notes?)\b/i,
    /\bgoing\s+concern\b/i,
  ],
  ACCOUNTING: [
    /\brestat(es?|ement|ing)\b[^.]{0,40}\b(financial|results|statements?)\b/i,
    /\bmaterial\s+weakness\b/i,
    /\bauditor\s+resign/i,
    /\bdelays?\b[^.]{0,30}\b(filing|10-[kq])\b/i,
    /\baccounting\s+(probe|investigation|irregularit)/i,
  ],
}

export const newsFlagSchema = z.object({
  flagClass: z.enum(NEWS_FLAG_CLASSES),
  headline: z.string(),
  publishedDate: z.string(),
  site: z.string().nullable(),
})
export type NewsFlag = z.infer<typeof newsFlagSchema>

export function detectNewsFlags(items: Array<{ title: string; publishedDate: string; site: string | null }>): NewsFlag[] {
  const flags: NewsFlag[] = []
  for (const item of items) {
    for (const flagClass of NEWS_FLAG_CLASSES) {
      if ((PATTERNS[flagClass] as RegExp[]).some((re) => re.test(item.title))) {
        flags.push({ flagClass, headline: item.title, publishedDate: item.publishedDate, site: item.site })
      }
    }
  }
  return flags
}
