# Draft server

A small Cloudflare Worker that keeps the rotisserie drafts and tells open pages about changes at once.
`rules.js` is the draft itself, `index.js` the storage and the network around it.

## Try it on this computer (no account needed)

    npm install                                                     once, in this folder
    PORT=4399 npm run draft-api                                     in ../: a pretend Meetups script, owner key "local"
    npx wrangler dev --port 8787 --var OWNER_CHECK:http://localhost:4399
    PUBLIC_API=http://localhost:4399 PUBLIC_DRAFT_API=http://localhost:8787 npm run dev      in ../

Then open `/bens-cube/draft/#admin=local`. Drafts made here stay in `.wrangler/`, out of git.

## Publish

    npx wrangler login        once: opens Cloudflare in the browser
    npm run deploy

The address it prints goes in `../src/data/draft.json` as `api`. Open pages reconnect by themselves.

## Good to know

- The owner key is the Meetups one. The server never holds it: it asks the Meetups script once a day whether
  a key is right, and keeps only its hash.
- Undo a bad release with `npx wrangler rollback`.
- Fallback: put the Meetups script's address (`api` in `../src/data/meetups.json`) in `../src/data/draft.json`.
  It answers the same requests from the Google Sheet, more slowly. Drafts don't move between the two.
