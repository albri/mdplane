import { useEffect, useMemo, useState } from 'react'
import { AbsoluteFill, continueRender, delayRender, interpolateColors } from 'remotion'
import { Grid } from './iso.tsx'
import { EDIT, type Job, playJob } from './job.ts'
import { Notes, ramp, Statement, travel, useT } from './motion.tsx'
import { App } from './scenes/app.tsx'
import { Overview } from './scenes/overview.tsx'
import { History, Opening, Wordmark } from './scenes/mark.tsx'
import {
  ANSWERED,
  APP,
  type Cue,
  cuesOf,
  DURATION,
  HISTORY,
  LINK,
  NAME,
  REFUSED,
  sheetAt,
} from './script.ts'
import { Sound } from './sound.tsx'
import { BLUE, DEEP, MONO } from './theme.ts'

export { DURATION }

// The landing page's title (apps/site/src/pages/index.html), which the share card states too.
export const TITLE = 'A shared worklog any agent can join with one URL'
export const ADDRESS = 'mdplane.dev'

// The job, played once for each page that renders the film.
function useJob(): Job | null {
  const [job, setJob] = useState<Job | null>(null)
  const [handle] = useState(() => delayRender('Playing the job'))
  useEffect(() => {
    void playJob().then((played) => {
      setJob(played)
      continueRender(handle)
    })
  }, [handle])
  return job
}

const Words = ({ job }: { job: Job }) => (
  <>
    <Statement
      text={'A shared worklog\nany agent can join\nwith one URL'}
      at={3.4}
      exit={8.6}
      size={104}
      top={350}
    />
    <Statement
      text={'Tell your agent what you want done.\nIt plans the work as tasks.'}
      at={10.4}
      exit={16.8}
    />
    <Statement
      text={"Give the other agents the link.\nThere's nothing to install."}
      at={LINK}
      exit={22.4}
    />
    <Statement
      text={'Agents claim a task first,\nso only one holds it at a time.'}
      at={23.4}
      exit={28.3}
    />
    <Statement text={'Each step they finish\nadds a block to its task.'} at={29} exit={41.4} />
    <Statement text="When it needs you, it turns amber." at={43.2} exit={59.6} />
    <Statement text="Read it as a board, or as messages." at={60.4} exit={67.6} />
    <Statement
      text={'Changing an old entry\nchanges every hash after it.'}
      at={HISTORY.entries + 2.6}
      exit={HISTORY.fold - 0.4}
    />
    <Notes
      lines={[
        [LINK + 0.6, 'https://mdplane.dev/a/wk_7Qm2x9Lp4Rt8.••••'],
        [22.6, ''],
        [REFUSED.at + 0.7, `${job.refused} tries #${job.first}. It's taken.`],
        [28.3, ''],
        [HISTORY.edit, `#${job.edited} said “${EDIT.from}” Now it says “${EDIT.to}”`],
        [HISTORY.fold - 0.4, ''],
      ]}
    />
  </>
)

const Address = () => {
  const t = useT()
  return (
    <div
      style={{
        position: 'absolute',
        left: 803,
        top: 640,
        fontFamily: MONO,
        fontSize: 40,
        lineHeight: 1.3,
        color: '#dde5ff',
        opacity: ramp(t, NAME + 0.5, 0.6),
      }}
    >
      {ADDRESS}
    </div>
  )
}

// What isn't in the log: the link, the camera, the pointer and the history.
const REST: Cue[] = [
  { name: 'move', at: 1.5, level: 0.8 },
  { name: 'slab', at: 3.1, level: 1 },
  { name: 'move', at: 8.9, level: 0.6 },
  { name: 'link', at: LINK + 0.5, level: 1 },
  { name: 'move', at: 22.6, level: 0.6 },
  { name: 'refused', at: REFUSED.at + 0.5, level: 1 },
  { name: 'move', at: 33.6, level: 0.6 },
  { name: 'move', at: 46.6, level: 0.6 },
  ...APP.pointer.map(({ click }): Cue => ({ name: 'press', at: click, level: 1 })),
  { name: 'done-0', at: ANSWERED, level: 0.8 },
  { name: 'move', at: 75.4, level: 0.8 },
  ...Array.from({ length: 9 }, (_, i): Cue => ({
    name: `entry-${i}`,
    at: HISTORY.entries + i * HISTORY.apart + 0.15,
    level: 0.8,
  })),
  { name: 'press', at: HISTORY.edit, level: 1 },
  ...HISTORY.lands.map((frame, i): Cue => ({
    name: `broken-${HISTORY.lands.length - i}`,
    at: HISTORY.falls + frame / 60,
    level: 0.8,
  })),
  { name: 'move', at: HISTORY.fold, level: 0.8 },
  { name: 'close', at: NAME - 0.1, level: 1 },
]

const Sounds = ({ job }: { job: Job }) => {
  const cues = useMemo(() => [...cuesOf(job), ...REST], [job])
  return cues.map(({ name, at, level }, i) => <Sound key={i} name={name} at={at} level={level} />)
}

// The scenes keep the film's own time, which storyboard.md lists.
export function Film() {
  const t = useT()
  const job = useJob()
  // The ground goes dark for the history, as it does under the hood on the landing page.
  const deep = ramp(t, 75.4, 1.2, travel) - ramp(t, HISTORY.fold, 1.4, travel)
  const above = 1 - ramp(t, 75.4, 1.1, travel)
  return (
    <AbsoluteFill style={{ background: interpolateColors(deep, [0, 1], [BLUE, DEEP]) }}>
      {t > 75 ? <Grid camera={sheetAt(t)} /> : null}
      {job ? (
        <>
          {above > 0 ? <Overview job={job} shown={above} /> : null}
          {t > APP.enter - 0.2 && t < APP.exit + 0.6 ? <App job={job} /> : null}
          <History job={job} />
          <Words job={job} />
          <Sounds job={job} />
        </>
      ) : null}
      <Opening />
      <Wordmark />
      <Address />
    </AbsoluteFill>
  )
}
