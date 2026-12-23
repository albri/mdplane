# The mdplane film

A 1:35 film for the top of the README: what mdplane is, how it works and why you can trust the log.
It is made with [Remotion](https://www.remotion.dev) from the site itself. It runs the site's
overview and its reader, with the site's styles, and plays the landing page's job in them. So when
the site changes, the next render does too. The keys in it are made up and masked.

This package also draws the pictures in the README and the site's share card.

## Render it with one command

Run these from the repository root.

| Command                                 | What it does                                                                                     |
| --------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `pnpm --filter @mdplane/video render`   | Renders everything below.                                                                        |
| `pnpm --filter @mdplane/video film`     | Renders the film, `mdplane.mp4`.                                                                 |
| `pnpm --filter @mdplane/video sounds`   | Writes the film's sounds to `public/sounds/`. The film and the studio do this first.             |
| `pnpm --filter @mdplane/video pictures` | Renders the film's poster and the README's two diagrams, as `.webp` files in this folder.        |
| `pnpm --filter @mdplane/video card`     | Renders the share card, `apps/site/public/card.png`, which link previews show.                   |
| `pnpm --filter @mdplane/video icon`     | Renders the icon a phone shows on its Home Screen, `apps/site/public/apple-touch-icon.png`.      |
| `pnpm --filter @mdplane/video studio`   | Opens Remotion Studio, to scrub through the film while you change it.                            |
| `pnpm --filter @mdplane/video stills`   | Renders key frames to `out/stills/`. Add seconds, like `stills 25 46.5`, to render other frames. |

A still shows one frame on its own. To check how one beat leads to the next, render that part of the
film and watch it: `remotion render mdplane out/part.mp4 --frames=2900-3600`.

## Start with the storyboard

[`storyboard.md`](storyboard.md) has the brief, the style, the motion rules and the shot list. Then:

- `src/script.ts` says when everything happens: the camera, each entry of the log, the reader and
  the history. The scenes and the sounds take their times from it, so change them here.
- `src/job.ts` plays the job once, before the first frame, and says where each task stands.
- `src/overview.ts` runs the site's overview, `apps/site/src/reader/scene.ts`, a frame at a time.
  Each page that renders the film plays it from the start up to its own frame, which takes a few
  milliseconds.
- `src/scenes/overview.tsx` puts that on screen, and `src/scenes/app.tsx` puts the site's own `Reader`
  around it. The film loads the reader at each beat and moves its cards by the frame.
- `src/scenes/acts.tsx` runs the landing page's own pictures of the links and the race for a task, and
  draws the workspace's outline around the job. The sounds for those two are timed by hand in
  `src/Film.tsx`, so check them if the page's pictures change.
- `src/scenes/mark.tsx` is the logo that opens into a file, and the log that folds back into it.
- `src/iso.tsx` draws the site's blocks, `apps/site/src/iso.ts`, for that and for the pictures.
- `src/synth.ts` makes the sounds from code, and `src/sound.tsx` plays one.
- `src/stills.tsx` has the poster, the README's diagrams and the share card.

## Remotion is pinned to 4.0.533

Later versions download Chrome 157, whose headless shell hung on macOS 26 before it drew the first
frame. 4.0.533 uses Chrome 149. Keep every Remotion package on the same exact version.

Remotion Studio serves font files by their path, which doesn't resolve into a pnpm workspace's
shared `node_modules`. `webpack.ts` inlines the site's two fonts instead, so they load the same way
in the studio and in renders.

## Upload the film again after a render

GitHub plays a video in a README only when it was uploaded to GitHub, so the README embeds the film
by its `https://github.com/user-attachments/assets/…` URL. After a render, edit `README.md` on
github.com, drag `mdplane.mp4` into the editor, and replace the old URL with the new one, on its own
line. The player shows the film's first frame until you press play, which is why the film opens on
the logo. `poster.webp` is for anywhere that can't play video.

## The share card has its own layout

`apps/site/public/card.png` is the picture a link preview shows. It puts the logo, the title, a
drawing, a caption and the address where the cards of the author's other projects put theirs,
because the cards are shown side by side. When it changes, update the `og:image:alt` text in
`apps/site/src/pages/partials/card.html` to describe it.
