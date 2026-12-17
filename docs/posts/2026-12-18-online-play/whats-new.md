# What's new item and short versions (drafts, not wired in)

## Site What's new (English)

Not a new feature of its own (online play, Open games, My games, the reload pause, the Link app and phone hosting already
have their `features.js` entries and appear in What's new by themselves as each opens to everyone). If the owner wants one
line for the release that makes online play stable, it goes in **`web/news.js`**, at the top of `NEWS`, as a new entry (id =
the release day), in its `fixed` list (or a `note` for a word from the site):

```js
{
  id: '2026-12-18',            // the day of the release
  date: '2026-12-18',
  fixed: [
    'Online play: host a game, send the invite link or code, and friends join free in their browser. Joining no longer breaks after a site update.',
  ],
},
```

Ten languages: yes. Every English text of `news.js` is translated in the nine tables `web/i18n-<code>.js` (skill
web-languages: `node web/test/i18n-delta.mjs`, translate, `I18N_STRICT=1 node --test web/test/i18n.test.js`, commit the
English and the tables together). Wiring it in is a change to web/, so it goes through the reviewed branch, not docs/posts.

## Forum / Telegram (3 lines)

CM 01/02 Web now has online play: host a network game in your browser (Online, then Host and join), send friends the link or code, and they join free, with or without an account. Joining no longer breaks after a site update.
No friends handy? Open games lists games other players have opened, and My games keeps the games you hosted and joined, with Host again and Join again. If the host reloads or closes the tab, the game waits 5 minutes and your friends join again on their own (Club Legends first). PC players on 3.9.68 can join through CM01/02.app Link (new, not yet tried with a real 3.9.68 game). A community Discord is coming.
Details and who can host when: the Buy Me a Coffee post (link). Hosting is Club Legends first, joining is free for all.
