import type { UIEvent } from 'react'

/**
 * Fades the edges of a sideways-scrolling row so it is clear there is more.
 * The left fade grows from nothing as the row moves off its start; give the
 * row 24px of right padding so the last item is clear at the end.
 */
export const scrollFade = {
  className:
    '[mask-image:linear-gradient(to_right,transparent,black_var(--fade-l,0px),black_calc(100%-24px),transparent)] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden',
  onScroll: (event: UIEvent<HTMLElement>) =>
    event.currentTarget.style.setProperty('--fade-l', `${Math.min(event.currentTarget.scrollLeft, 24)}px`),
}
