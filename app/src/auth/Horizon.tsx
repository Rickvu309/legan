const tide = Array.from({ length: 42 }, (_, i) => {
  return [
    'M0', 127 + i * 5,
    'C260', 12 + i * 8, 406 - i * 5, 246 + i * 3, 686 - i * 3, 246 + i * 4,
    'S946', 152 + i * 5, 1120 + i, 152 + i * 4,
    'S1344', 213 + i * 4, 1440, 190 + i * 4,
  ].join(' ')
}).join(' ')

export function Horizon() {
  return (
    <div className="auth-sea" aria-hidden="true">
      <svg width="100%" height="100%" viewBox="0 0 1440 280" preserveAspectRatio="none" fill="none">
        <path d={tide} stroke="currentColor" strokeWidth=".8" vectorEffect="non-scaling-stroke" opacity=".32" />
      </svg>
      <svg className="auth-vessel" viewBox="0 0 124 128" fill="currentColor">
        <path d="M3 114Q52 121 121 111L107 123Q67 120 22 124Z" />
        <path d="M59 115V8M56 14Q26 40 10 106L55 106Z" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
        <path d="M62 12Q108 57 115 104Q88 100 62 110ZM51 39Q29 65 21 100Q37 97 51 99ZM59 5C48 1 42 5 32 9Q47 7 59 14Z" />
      </svg>
      <svg className="auth-gulls" viewBox="0 0 104 54" fill="currentColor">
        <path d="M44 11Q54 8 59 15Q62 7 76 4Q65 9 60 19Q54 12 44 11ZM1 44Q10 38 17 43Q19 37 26 35Q21 40 18 46Q9 42 1 44ZM77 40Q82 38 88 41Q92 36 100 36Q92 39 89 44Q83 40 77 40Z" />
      </svg>
    </div>
  )
}
