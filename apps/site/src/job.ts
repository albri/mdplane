// The job in the session that the landing page plays: gift cards for a shop. It's made up, and so are
// the agents who do it, in crew.ts.
//
// Each file's brief comes first, then its tasks. A task has a number to be named by, the numbers of
// the ones it needs after `<`, and `+` when it's only found once the work is under way. Its steps
// say what was found after `|`, and its last line is its result. A step for a person is asked about
// in the words after its `|`.
export type Work = {
  path: string
  title: string
  needs: string[]
  late: boolean
  steps: Array<{ name: string; found: string }>
  result: string
}

const JOB = `
web/checkout.md
Pay with a gift card at the checkout, alone or with another card.
1 Add a gift card field
- Draw the field | It sits under the discount code.
- Check the code as it's typed | Answers in 80 ms on staging.
= Works with two gift cards on one order. PR #512.
2 Split a payment between two cards < 1 8
- Charge what's left to the second card | Rounds in the shop's favour, never twice.
- Test a refund | Goes back to the gift card first.
= Split payments work, and so do refunds. PR #519.
3 Fix the total on narrow screens
= It wrapped under 360 px. PR #509.
4 Release the checkout < 1 2
- Run it on staging | 40 orders, no errors.
- For Jodie: approve the release | can this go live today?
- Release it | Live in every region.
= Live, with gift cards still switched off.
5 Say what's left on a card < 1 +
= Shown under the total once a card is used. PR #521.

api/gift-cards.md
Store, issue and redeem gift cards. A balance never goes below zero.
6 Store gift cards
- Write the migration | Two tables and one index.
- Run it on a copy | 90 seconds on last night's copy.
= Merged, and run on staging. PR #507.
7 Issue a card < 6
- Make the code | 16 characters, none that look alike.
- Email it | Arrives in under a minute.
- Log who issued it | In the audit log, with the order.
= Cards are issued as soon as an order is paid. PR #511.
8 Redeem a card < 6
- Hold the amount | For 15 minutes, then it's let go.
- Take it when the order's paid | In the same transaction as the order.
= Two orders can't spend the same balance. PR #514.
9 Stop people guessing codes < 8
- Count the misses | By card and by address.
- Lock after five | For an hour.
= Locked after five misses. PR #518.
10 Expire old cards < 11
= They expire after two years, with a reminder a month before.
11 For Alex: should gift cards expire after two years?
= Yes.

mobile/app.md
The same in the app, and a card in the phone's wallet.
12 Add a card to the wallet < 7
- Sign the pass | With the shop's own certificate.
- Update it when it's spent | Within a few seconds.
= Works in both wallets. PR #88.
13 Scan a card's code
- Read it with the camera | Works at arm's length.
- Work in the dark | Turns the light on by itself.
= Scans in about a second. PR #86.
14 Send the app to the stores < 12 13
- Build it | Version 4.2, 31 MB.
- For Alex: check the screenshots | can you check the new screenshots?
- Submit it | In review.
= Approved in both stores.
15 Show a card without signal < 12 +
= The last balance shows, with its date. PR #90.

docs/help.md
What people ask before they buy one, in plain words.
16 Explain how to give a card
- Write it | Five steps and a picture.
- Read it aloud | Two sentences were too long.
= Published behind the switch.
17 Answer the refund questions < 8
= Six questions, each checked against the API.
18 Translate the help < 16
- French | Checked by a second agent.
- German | Checked by a second agent.
- Spanish | One phrase changed for Mexico.
= Three languages, all in the repo. PR #44.

data/reports.md
Finance needs to know what's been sold and what's still owed.
19 Count the cards sold < 7
= By day, shop and value.
20 Report what's still owed < 8
- Add up the balances | Matches the ledger to the penny.
- Run it each night | At 02:00, in four seconds.
= Finance gets it every morning.
21 Share the dashboard with finance < 19 20
= Shared with the finance group, read only.

infra/rollout.md
Switch it on a little at a time, and off again in one step.
22 Add a switch for gift cards
- Add it, switched off | Off in every region.
- Try it both ways | Takes three seconds to change.
= One switch for the site, the app and the API.
23 Load test the API < 8
- A busy Friday | 1,200 orders a minute, no errors.
- Five times that | Slower past 4,000. Added a replica.
= Good for five times a busy Friday.
24 Turn it on for one shop < 4 22 23
- Watch the errors for an hour | None.
= On in one shop, with 12 cards sold.
25 Turn it on everywhere < 24 14
- For Jodie: say when | can every shop have it now?
- Turn it on | On in all 38 shops.
= Gift cards are live.
26 Warn someone when a payment fails < 22 +
= Pages whoever is on call after three in a minute.
`

export type Brief = { path: string; body: string }

export function jobOf(text = JOB): { briefs: Brief[]; works: Map<string, Work> } {
  const briefs: Brief[] = []
  const works = new Map<string, Work>()
  for (const part of text.trim().split('\n\n')) {
    const [path = '', about = '', ...lines] = part.split('\n')
    briefs.push({ path, body: `# ${path.replace(/^.*\/|\.md$/g, '')}\n\n${about}\n` })
    let work: Work | undefined
    for (const line of lines) {
      const task = /^(\d+) ([^<+]+?)(?: < ([\d ]+?))?( \+)?$/.exec(line)
      if (task) {
        const [, number = '', title = '', needs = '', late] = task
        work = {
          path,
          title,
          needs: needs.split(' ').filter(Boolean),
          late: Boolean(late),
          steps: [],
          result: '',
        }
        works.set(number, work)
      } else if (line.startsWith('=')) {
        if (work) work.result = line.slice(2)
      } else {
        const [name = '', found = ''] = line.slice(2).split(' | ')
        work?.steps.push({ name, found })
      }
    }
  }
  return { briefs, works }
}
