// What the server's push notifications share with the reader. Apart from the news in them, which a
// page without a live workspace has no use for.

// What a push message carries, encrypted, to the reader's service worker: the workspace's ID, what
// to call it and its news. It can't carry a link, since the server keeps only the hash of one.
// `greeting` marks the one someone gets for turning them on, which they're waiting to see.
export type PushMessage = { id: string; name: string; text: string; greeting?: true }

// What turning notifications on sends at once, to show that they arrive.
export const GREETING =
  "Notifications are on. You'll hear when the work is done, an agent is stuck or a claim runs out."
