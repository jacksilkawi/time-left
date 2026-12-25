import type { Run } from '../types'
import { estimate } from './estimate'
import type { Past } from './estimate'
import { progress } from './run'

/** How full the circle is. No share means Claude is working and the end is unknown. */
export type Ring = { state: 'working' | 'done' | 'stopped'; share: number | null }

/** Only a finished prompt fills the circle. */
const ALMOST = 0.97

export const ring = (run: Run, now: number, past: Past): Ring => {
  const steps = progress(run)

  if (run.outcome === 'done') return { state: 'done', share: 1 }
  if (run.outcome === 'stopped') {
    return { state: 'stopped', share: steps ? steps.done / steps.total : 0 }
  }

  const elapsed = now - run.startedAt
  const found = estimate(run, now, past)
  if (found === null) return { state: 'working', share: ALMOST }
  // Without steps or enough past prompts there is nothing to measure progress by.
  if (steps === null && found.basis === 'guess') return { state: 'working', share: null }

  return { state: 'working', share: Math.min(ALMOST, elapsed / (elapsed + found.mid)) }
}

const RADIUS = 8
const AROUND = 2 * Math.PI * RADIUS
/** The markup is drawn as an image, out of reach of the theme: these suit light and dark. */
const COLORS = { working: '#D97757', done: '#3FA66B', stopped: '#8A8A8A', track: '#8A8A8A' }

/** The circle as a picture. `seconds` turns it while the end is unknown. */
export const ringSvg = ({ state, share }: Ring, seconds: number): string => {
  const length = (Math.round((share ?? 0.25) * 100) / 100) * AROUND
  const turn = share === null ? (seconds * 45) % 360 : 0
  const circle = `cx="10" cy="10" r="${RADIUS}" fill="none" stroke-width="3"`
  const arc =
    length > 0
      ? `<circle ${circle} stroke="${COLORS[state]}" stroke-linecap="round" stroke-dasharray="${length.toFixed(2)} ${AROUND.toFixed(2)}" transform="rotate(${turn - 90} 10 10)"/>`
      : ''
  const tick =
    state === 'done'
      ? `<path d="M6.8 10.2l2.2 2.2 4.2-4.6" fill="none" stroke="${COLORS.done}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>`
      : ''

  return `<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 20 20"><circle ${circle} stroke="${COLORS.track}" stroke-opacity="0.3"/>${arc}${tick}</svg>`
}

/** The circle as one character, for the terminal. */
export const ringGlyph = ({ share }: Ring, seconds: number): string =>
  share === null ? '◐◓◑◒'.charAt(seconds % 4) : '○◔◑◕●'.charAt(Math.floor(share * 4))

/** The circle in words, for people who cannot see it. */
export const ringText = ({ state, share }: Ring): string => {
  if (state !== 'working') return state === 'done' ? 'Done' : 'Stopped'

  return share === null ? 'Working' : `About ${Math.round(share * 100)}% done`
}
