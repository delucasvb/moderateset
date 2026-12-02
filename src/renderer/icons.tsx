// SVGs copied from design/prototype.dc.html.
const star = 'M12 3l2.6 5.6 6.1.6-4.6 4.1 1.3 6-5.4-3.1-5.4 3.1 1.3-6-4.6-4.1 6.1-.6z'

export const SearchIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#9A968E" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></svg>
)
export const HandleIcon = () => (
  <svg width="10" height="16" viewBox="0 0 10 16" fill="#6E6B65" aria-hidden="true">{[3, 8, 13].map((y) => [3, 7].map((x) => <circle key={`${x}${y}`} cx={x} cy={y} r="1.4" />))}</svg>
)
export const PinIcon = ({ on }: { on: boolean }) => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill={on ? '#E0A050' : 'none'} stroke={on ? '#E0A050' : '#7C7871'} strokeWidth="2" strokeLinejoin="round" aria-hidden="true"><path d={star} /></svg>
)
export const PlayIcon = () => (
  <svg width="12" height="12" viewBox="0 0 24 24" fill="#141413" aria-hidden="true"><path d="M7 4l13 8-13 8z" /></svg>
)
export const CloseIcon = () => (
  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
)
/** A window with a side panel: on the right (details), or on the left (sessions). */
export const PanelIcon = ({ left = false }: { left?: boolean }) => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#B5B1A9" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2" /><path d={left ? 'M9 4v16' : 'M15 4v16'} /></svg>
)

/** A session that runs sealed with snitcher. */
export const LockIcon = () => (
  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V7a4 4 0 018 0v4" /></svg>
)
