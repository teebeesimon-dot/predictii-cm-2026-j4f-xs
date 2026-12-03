import {
  TEAM_IMAGES_BY_COMPETITION,
  type CompetitionId,
} from '@/lib/editions'
import { getFlagUrl } from '@/lib/flags'
import { getTeamImage } from '@/lib/team-images'
import { cn } from '@/lib/utils'

// Afișează numele unei echipe împreună cu steagul ei.
// `align` controlează ordinea: 'left' = steag apoi nume (echipa gazdă în dreapta
// terenului folosește 'right' pentru a alinia steagul lângă scor).
export function TeamName({
  team,
  competition,
  align = 'left',
  className,
  flagSize = 20,
  wrap = false,
  layout = 'inline',
}: {
  team: string
  competition?: CompetitionId
  align?: 'left' | 'right'
  className?: string
  flagSize?: 20 | 40 | 80
  wrap?: boolean
  layout?: 'inline' | 'stacked'
}) {
  const flag = competition
    ? getTeamImage(team, competition, flagSize)
    : getFlagUrl(team, flagSize)
  const isClubLogo =
    competition !== undefined &&
    TEAM_IMAGES_BY_COMPETITION[competition] === 'clubs'
  const logoFrameClass = isClubLogo
    ? flagSize >= 80
      ? 'size-14 sm:size-20'
      : flagSize >= 40
        ? 'size-10'
        : 'size-8'
    : flagSize >= 80
      ? 'h-10 w-14 sm:h-14 sm:w-20'
      : flagSize >= 40
        ? 'h-5 w-7'
        : 'h-3.5 w-5'

  const flagEl = (
    <span
      className={cn(
        'flex shrink-0 items-center justify-center',
        logoFrameClass,
      )}
    >
      {flag ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={flag}
          alt=""
          aria-hidden="true"
          width={flagSize}
          height={flagSize}
          className={cn(
            cn(
            'max-h-full max-w-full object-contain',
            isClubLogo && 'rounded-full bg-white p-1 shadow-sm dark:bg-white',
          ),
          )}
          loading="lazy"
          decoding="async"
          onError={(event) => {
            event.currentTarget.style.visibility = 'hidden'
          }}
        />
      ) : null}
    </span>
  )

  const nameEl = (
    <span
      className={cn(
        layout === 'stacked'
          ? 'w-full min-w-0 whitespace-normal break-words text-center [overflow-wrap:normal]'
          : wrap
            ? 'min-w-0 flex-1 whitespace-normal break-words [overflow-wrap:normal]'
            : 'min-w-0 truncate',
      )}
    >
      {team}
    </span>
  )

  // Pentru echipa gazdă ('right') punem numele întâi și steagul la final, ca
  // steagul să stea lângă scor/„vs". Nu folosim flex-row-reverse fiindcă inversa
  // direcția de aliniere (justify-end) și împingea grupul în partea greșită.
  return (
    <span
      className={cn(
        'flex min-w-0',
        layout === 'stacked'
          ? 'w-full flex-col items-center gap-2 text-center'
          : cn('items-center', isClubLogo ? 'gap-2.5' : 'gap-2'),
        className,
      )}
    >
      {layout === 'stacked' ? (
        <>{flagEl}{nameEl}</>
      ) : align === 'right' ? (
        <>
          {nameEl}
          {flagEl}
        </>
      ) : (
        <>
          {flagEl}
          {nameEl}
        </>
      )}
    </span>
  )
}
