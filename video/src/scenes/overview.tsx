// The job itself, drawn by the site's overview, with the name of whoever it's waiting for.
import { type CSSProperties, useLayoutEffect, useRef } from 'react'
import { useCurrentFrame } from 'remotion'
import { Player } from '../overview.ts'
import type { Job } from '../job.ts'
import { ramp } from '../motion.tsx'
import { APP, scriptOf } from '../script.ts'
import { FPS, H, SANS, W } from '../theme.ts'

const NAME: CSSProperties = {
  position: 'absolute',
  left: 0,
  top: 0,
  padding: '7px 20px 9px',
  borderRadius: 99,
  background: 'var(--ask)',
  color: 'var(--on-ask)',
  fontFamily: SANS,
  fontWeight: 650,
  fontSize: 30,
  lineHeight: 1.2,
  letterSpacing: '-0.01em',
}

export function Overview({ job, shown }: { job: Job; shown: number }) {
  const frame = useCurrentFrame()
  const t = frame / FPS
  // In the reader it stops at the sidebar, and the other views take its place.
  const inReader = ramp(t, APP.enter, 0.7) - ramp(t, APP.exit, 0.5)
  const away = ramp(t, APP.board, 0.3) - ramp(t, APP.exit + 0.35, 0.6)
  const edge = `rgb(0 0 0 / ${1 - inReader})`
  const canvas = useRef<HTMLCanvasElement>(null)
  const names = useRef<HTMLDivElement>(null)
  const drawing = useRef<Player>(null)
  useLayoutEffect(() => {
    if (!canvas.current || !names.current) return
    drawing.current ??= new Player(canvas.current, job, scriptOf(job))
    drawing.current.draw(frame)
    const { labels } = drawing.current
    for (const name of names.current.children) {
      if (!(name instanceof HTMLElement)) continue
      const label = labels.find(({ seq }) => String(seq) === name.dataset['task'])
      name.style.opacity = String(label ? Math.max(0, label.shown * 1.6 - 0.6) : 0)
      if (label)
        name.style.transform = `translate(${label.x}px, ${label.y}px) translate(-50%, -100%)`
    }
  })
  return (
    <div
      style={{
        position: 'absolute',
        inset: 0,
        opacity: shown * (1 - away),
        maskImage: `linear-gradient(90deg, ${edge} 440px, #000 500px)`,
      }}
    >
      <canvas ref={canvas} style={{ position: 'absolute', width: W, height: H }} />
      <div ref={names}>
        {[...job.people].map(([task, name]) => (
          <div key={task} data-task={task} style={NAME}>
            {name}
          </div>
        ))}
      </div>
    </div>
  )
}
