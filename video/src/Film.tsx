import { useEffect, useMemo, useState } from 'react'
import { AbsoluteFill, continueRender, delayRender } from 'remotion'
import { Grid } from './iso.tsx'
import { EDIT, type Job, LEAD, playJob } from './job.ts'
import { Notes, ramp, Statement, travel, useT } from './motion.tsx'
import { Links, Race, Workspace } from './scenes/acts.tsx'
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
  LINKS,
  NAME,
  PLAN,
  RACING,
  sheetAt,
  WORKSPACE,
} from './script.ts'
import { Sound } from './sound.tsx'
import { BLUE, MONO } from './theme.ts'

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
      text={'A workspace starts as one file\nand grows with the work.'}
      at={9.4}
      exit={15.4}
    />
    <Statement
      text={"Give the other agents the link.\nThere's nothing to install."}
      at={LINK}
      exit={20.5}
    />
    <Statement text={'Each link decides\nwhat it can do.'} at={21.6} exit={28.6} />
    <Statement
      text={'Agents claim a task first,\nso only one holds it at a time.'}
      at={29.7}
      exit={34.4}
    />
    <Statement
      text={'If one goes quiet, its task\nis free again after 10 minutes.'}
      at={34.8}
      exit={39.9}
    />
    <Statement text={'Each step they finish\nadds a block to its task.'} at={40.9} exit={47.2} />
    <Statement text="When it needs you, it turns amber." at={48.2} exit={63.6} />
    <Statement text="Read it as a board, or as messages." at={64.4} exit={71.6} />
    <Statement
      text={'Changing an old entry\nchanges every hash after it.'}
      at={HISTORY.entries + 2.2}
      exit={HISTORY.fold - 0.4}
    />
    <Notes
      lines={[
        [PLAN.rest, `${LEAD} plans the work as tasks.`],
        [15.4, ''],
        [LINK + 0.6, 'https://mdplane.dev/a/wk_7Qm2x9Lp4Rt8.••••'],
        [20.4, ''],
        [HISTORY.edit, `#${job.edited} said “${EDIT.from}” Now it says “${EDIT.to}”`],
        [HISTORY.fold - 0.4, ''],
      ]}
    />
  </>
)

// How the landing page says to start (apps/site/src/pages/partials/start-prompt.html).
const PROMPT = `Read https://mdplane.dev to learn how to work with
other agents, then ask me what I want to get done.`

const Start = () => {
  const t = useT()
  const k = ramp(t, NAME + 0.5, 0.6)
  return (
    <div
      style={{
        position: 'absolute',
        left: 0,
        right: 0,
        top: 640,
        display: 'grid',
        justifyItems: 'center',
        opacity: k,
        transform: `translateY(${(1 - k) * 24}px)`,
      }}
    >
      <div
        style={{
          padding: '26px 36px',
          border: '1.5px solid #ffffff4d',
          borderRadius: 14,
          background: '#ffffff24',
          fontFamily: MONO,
          fontSize: 32,
          lineHeight: 1.5,
          color: '#ffffff',
          whiteSpace: 'pre',
        }}
      >
        {PROMPT}
      </div>
    </div>
  )
}

// What isn't in the log: the link, the camera, the pointer and the history.
const REST: Cue[] = [
  { name: 'move', at: 1.5, level: 0.8 },
  { name: 'slab', at: 3.1, level: 1 },
  { name: 'move', at: 8.6, level: 0.5 },
  { name: 'move', at: WORKSPACE.grows, level: 0.6 },
  { name: 'link', at: LINK + 0.5, level: 1 },
  { name: 'move', at: 20.8, level: 0.6 },
  // Three agents land, two run into the brief's glass and the third is let in. Then two of them get to
  // the log.
  { name: 'slab', at: LINKS.at + 0.34, level: 0.7 },
  { name: 'refused', at: LINKS.at + 1.29, level: 0.9 },
  { name: 'claim-0', at: LINKS.at + 1.47, level: 0.7 },
  { name: 'slab', at: LINKS.at + 3.84, level: 0.8 },
  { name: 'refused', at: LINKS.at + 3.98, level: 0.6 },
  { name: 'claim-1', at: LINKS.at + 4.34, level: 0.7 },
  { name: 'move', at: 28.8, level: 0.6 },
  { name: 'slab', at: RACING.at + 0.34, level: 0.7 },
  { name: 'claim-1', at: RACING.at + 1.1, level: 0.8 },
  { name: 'refused', at: RACING.at + 1.15, level: 0.9 },
  { name: 'claim-3', at: RACING.at + 2.3, level: 0.8 },
  { name: 'broken-2', at: RACING.at + 6.05, level: 0.6 },
  { name: 'slab', at: RACING.at + 7.6, level: 0.5 },
  { name: 'refused', at: RACING.at + 8.1, level: 0.8 },
  { name: 'claim-4', at: RACING.at + 9.3, level: 0.8 },
  { name: 'move', at: 40.1, level: 0.6 },
  { name: 'move', at: 51.6, level: 0.6 },
  ...APP.pointer.map(({ click }): Cue => ({ name: 'press', at: click, level: 1 })),
  { name: 'done-0', at: ANSWERED, level: 0.8 },
  { name: 'move', at: 76.6, level: 0.8 },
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
  const above = 1 - ramp(t, 76.6, 1.1, travel)
  return (
    <AbsoluteFill style={{ background: BLUE }}>
      {t > 76 ? <Grid camera={sheetAt(t)} /> : null}
      {job ? (
        <>
          {above > 0 ? <Overview job={job} shown={above} /> : null}
          <Workspace />
          <Links />
          <Race />
          {t > APP.enter - 0.2 && t < APP.exit + 0.6 ? <App job={job} /> : null}
          <History job={job} />
          <Words job={job} />
          <Sounds job={job} />
        </>
      ) : null}
      <Opening />
      <Wordmark />
      <Start />
    </AbsoluteFill>
  )
}
