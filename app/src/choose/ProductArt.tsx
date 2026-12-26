import { Icon } from '../design-system/signin.ts'

const ink = 'currentColor'
const paper = 'var(--raised)'
const soft = 'var(--product-tint)'
const med = 'var(--product-mid)'

function Unit({ x, y }: { x: number; y: number }) {
  return (
    <g transform={`translate(${x} ${y})`}>
      <path fill={soft} d="M-28 0 0 14 28 0V30L0 44-28 30Z" />
      <path d="M0 14V44L28 30V0Z" fill={ink} />
      <path fill={paper} d="M-28 0 0 -14 28 0 0 14Z" />
      <path d="M-13 0 0 -6.5 13 0 0 6.5Z" fill={med} stroke="none" />
      <path d="m-21 12 11 5.5m-11 1 6 3" />
    </g>
  )
}

function Terminal({ x, y }: { x: number; y: number }) {
  return (
    <g transform={`translate(${x} ${y})`}>
      <path fill={ink} d="M-17 0 4 -10 18 -3v6L-3 14-17 7Z" />
      <path fill={paper} d="m-17 0 21-10 14 7L-3 8Z" />
      <path fill={soft} d="M-17 0v7l14 7V8Z" />
      <path d="m-6 0 9-4" />
      <circle cx="7" cy="5.5" r="1.5" stroke="none" fill={paper} />
    </g>
  )
}

export function ProductArt({ id, icon }: { id: string; icon: string }) {
  if (!['task', 'factory', 'router', 'bot'].includes(id))
    return (
      <span className="choose-art">
        <Icon name={icon} size={36} />
      </span>
    )
  return (
    <svg
      aria-hidden="true"
      className="choose-art"
      viewBox="0 0 200 128"
      fill="none"
      stroke={ink}
      strokeWidth="1.55"
      strokeLinejoin="round"
      strokeLinecap="round"
    >
      {id === 'task' && (
        <g transform="translate(100 51)">
          {[26, 13, 0].map((y, i) => (
            <g key={i} transform={`translate(0 ${y})`}>
              <path fill={i === 0 ? ink : med} d="M-61 4v5q0 3 4 5l46 23q5 2 10 0l58-29q4-2 4-5v-5Z" />
              <path
                fill={i === 0 ? med : i === 1 ? soft : paper}
                d="M-58 0 1-30q5-2 10 0L58-7q6 3 0 6L-1 29q-5 2-10 0L-58 6Q-64 3-58 0Z"
              />
            </g>
          ))}
          <g transform="matrix(.92 .46 -.94 .47 -2 -1)">
            <path d="M-20-22H10" strokeWidth="4" />
            {[-6, 8, 22].map((y, i) => (
              <g key={i}>
                <circle cx="-17" cy={y} r="4.2" fill={i === 0 ? ink : soft} />
                <path d={`M-6 ${y}h${i === 1 ? 19 : 29}`} strokeWidth="2" />
              </g>
            ))}
          </g>
        </g>
      )}
      {id === 'factory' && (
        <>
          <Unit x={100} y={46} />
          <Unit x={68} y={62} />
          <Unit x={132} y={62} />
          <Unit x={100} y={78} />
          <Unit x={100} y={33} />
        </>
      )}
      {id === 'router' && (
        <>
          <path d="m100 58 44 22M100 58 56 80M100 62v36" strokeDasharray="3 4" />
          <Terminal x={48} y={83} />
          <Terminal x={152} y={83} />
          <Terminal x={100} y={104} />
          <path fill={soft} d="M57 39v19q0 3 4 5l32 16q6 3 12 0l35-17q3-2 3-5V39Z" />
          <path fill={ink} d="M99 61v19q3 1 7-1l34-17q3-2 3-5V39Z" />
          <path fill={paper} d="M60 36 94 19q6-3 12 0l34 17q6 3 0 6l-34 17q-6 3-12 0L60 42q-6-3 0-6Z" />
          <path d="M83 38l17 8 16-8m-16 8V31" strokeWidth="2.5" />
          {[82, 117, 100].map((x) => (
            <ellipse key={x} cx={x} cy={x === 100 ? 31 : 37} rx="4" ry="2" fill={ink} />
          ))}
          <path d="m66 52 14 7m-14-2 10 5" />
          {[111, 118, 125].map((x) => (
            <circle key={x} cx={x} cy={71 - (x - 100) * 0.5} r="1.8" fill={paper} stroke="none" />
          ))}
        </>
      )}
      {id === 'bot' && <Bot />}
    </svg>
  )
}

function Bot() {
  return (
    <g stroke="var(--bot-outline)" strokeWidth="1.6">
      <path
        d="M66 29L82 22Q87 20 94 21L145 36Q156 39 156 52V76Q156 82 151 87L137 100Q133 104 126 106L111 109Z"
        fill="var(--bot-side)"
      />
      <path d="M65 29L82 22Q87 20 94 21L145 36Q152 38 154 43L135 51Z" fill="var(--bot-light)" />
      <path
        d="M75 28L128 43Q140 46 140 58V80Q140 86 135 91L121 105Q116 110 109 108L55 93Q44 90 44 79V57Q44 52 48 47L63 31Q68 26 75 28Z"
        fill="var(--bot-shell)"
      />
      <path d="M70 34L126 50Q134 52 134 61" stroke="var(--on-fill)" strokeWidth="2.5" />
      <path d="M146 58l5-2m-5 8 5-2m-5 8 5-2" strokeWidth="2.6" />
      <g transform="matrix(1 .28 0 1 52 44)">
        <rect x="0" y="0" width="75" height="40" rx="16" fill="var(--bot-light)" stroke="var(--bot-outline)" />
        <rect x="0" y="-3" width="75" height="40" rx="16" fill="var(--bot-outline)" stroke="var(--bot-screen)" />
        <rect x="3" y="0" width="69" height="34" rx="14" fill="var(--bot-screen)" stroke="none" />
        <g fill="var(--on-fill)" stroke="var(--bot-light)" strokeWidth="2">
          <rect x="13" y="7" width="15" height="19" rx="6" />
          <rect x="42" y="7" width="15" height="19" rx="6" />
        </g>
      </g>
      <path stroke="var(--bot-outline)" strokeWidth="3" d="m74 39 13 3.65" />
      <circle cx="55" cy="85" r="1.45" fill="var(--bot-outline)" stroke="none" />
      <circle cx="111" cy="102.25" r="1.45" fill="var(--bot-outline)" stroke="none" />
    </g>
  )
}
