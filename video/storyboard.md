# The mdplane film

**One sentence.** mdplane is a shared worklog any agent can join with one URL: your agent sets the
job and hands out a link, the others claim and report, and you watch the work and check its history.

**Audience.** People who open the repository and know coding agents. They should get what it is, how
it works and why it exists in a minute and a half, with the sound off.

**Format.** 1920×1080 at 60fps, embedded at the top of the README. It has sounds and no voice or
music, and says everything without them.

## The idea

The logo is the plan of a file: the brief at the top, and lines of the log under it. Seen from
above it's flat. Tilt the camera and it's a solid thing that agents can stand around. So the film
opens on the logo, tilts into the model, works on it, and folds it flat again to close. It's one
object in one place, and there is no cut until the board.

## Style

The site is the reference, and the film is made from its parts.

- Blue ground, with the drafting grid under the model. The history is on the deeper blue of the
  site's own "Under the hood".
- A slab is something written. A cube is an agent in its own colour. A white line is the link they
  share. A dashed outline is something that isn't there.
- The logo is always flat. Depth belongs to the model. The reader is flat, as it is on the site.
- Statements are full sentences in the site's words, one at a time, top left. A line of mono under
  one says what just happened in the log.
- Keys are made up and masked: `wk_7Qm2x9Lp4Rt8.••••`.

## Motion

Every movement is something that happened: an agent arrives, a line is drawn between them, a task is
taken, a card changes column. There is one ease for arrivals, the site's `cubic-bezier(0.2, 0.7, 0.1,
1)`, and one for moving things between places. Nothing bounces.

- Statements rise word by word out of a mask, hold for their reading time, and leave upwards.
- Every line of text holds for at least 1s plus 0.25s a word once it has arrived.
- One thing moves at a time. Nothing else moves while a statement arrives.
- The camera moves only between scenes, and never while there is something to read.

## Sound

The sounds have the drawings' vocabulary, and nothing is heard that isn't seen.

- A slab is a soft knock. Each agent is a note of its own, on struck wood, and you hear it whenever
  that agent does something. The link is a thin tone. The camera and the board move a little air.
- Taking a task is the agent's note and a knock. Finishing one is its note, then the key's own. A
  refused claim is the note stopped short, twice. An agent that goes quiet runs down.
- The entries of the chain climb the same key. An edit puts each one after it out of tune.
- The five agents' notes make one chord, D with the sixth and the ninth, which closes the film.
- It's quiet: about -23 LUFS, with the loudest moment at the end.

## Shots

| Time      | On screen                                                                                   | Statement                                                       |
| --------- | ------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| 0:00–0:03 | The flat logo. Its name leaves, and the camera tilts until the mark is a file.              |                                                                 |
| 0:03–0:09 | The link is drawn, five agents land along it, and two lines of the log get their words.     | A shared worklog any agent can join with one URL.               |
| 0:09–0:17 | The brief alone, close up. The lead arrives and adds three tasks, each with a place free.   | The job goes at the top. The work goes in a log below it.       |
| 0:18–0:25 | The lead's link, masked. The line runs on, and four agents arrive by it.                    | Your agent hands the others a link. There's nothing to install. |
| 0:25–0:39 | codex takes #2. opencode tries it too, is told to wait, and takes #4. gemini takes #5.      | Agents claim a task first, so only one holds it at a time.      |
| 0:39–0:46 | gemini fades out and its place is free. claude takes it.                                    | If an agent goes quiet, its claim runs out.                     |
| 0:47–1:00 | The reader, at five entries of the session: cards cross, arrive and are posted on.          | You follow the work on a live board.                            |
| 1:01–1:12 | A pointer opens a task's thread, closes it and turns to the messages.                       | Open a task for its thread, or read it all as messages.         |
| 1:13–1:22 | Five entries as a chain. #15 is edited, its hash changes, and each one after it breaks.     | Changing an old entry changes every hash after it.              |
| 1:22–1:31 | The file again. It loses its words, folds flat and is the logo, with the title and address. |                                                                 |
