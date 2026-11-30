# Fantasy Golf League

Fantasy golf for 8 friends. Draft 6 golfers, start 4 each week, and score the real prize money they win. The regular season runs 29 weeks of 2027 PGA Tour events, then the top 6 play a 3-week playoff in which seeds 1 and 2 get byes.

Everything runs on Cloudflare's free plan:

- **Site and API**: one Cloudflare Worker (`src/worker.js`) that also serves `public/index.html`.
- **Database**: Cloudflare D1, which holds the draft, rosters, lineups, waivers and weekly results.
- **Live scores**: ESPN only serves its golf feed to browsers, so the page loads the leaderboard from ESPN in the viewer's own browser (about once a minute while it's open during play) and saves the results to D1 through `/api/results` for everyone to share. If nobody opens the site during an event, the next visit within about two weeks fills that week in. Final payouts are recorded once ESPN posts them. If ESPN never posts them, the week is finalized on estimated payouts 48 hours after the final round.
- **Saves** are open to anyone with the link. To require a PIN instead, add a `LEAGUE_PIN` secret in the Worker's settings. The page then asks for it once per device.

## One-time setup (Cloudflare dashboard)

1. **Create the database.** Go to Workers & Pages → D1 SQL Database → Create, and name it `fml`. Copy its **Database ID** into `wrangler.toml` (replacing `REPLACE_WITH_D1_DATABASE_ID`), then commit.
2. **Create the Worker from this repo.** Go to Workers & Pages → Create → Import a repository, pick this GitHub repo, and deploy with the default settings. The build command can be blank, and the deploy command is `npx wrangler deploy`.
3. **(Optional) Require a PIN.** In the Worker, go to Settings → Variables and Secrets → Add, and create a secret named `LEAGUE_PIN`. Without it, anyone with the link can save.
4. **Open the site** at the `*.workers.dev` URL Cloudflare shows you. The database tables are created and seeded on the first visit.

Every push to `main` redeploys automatically.

## Changing things

- Page: edit `src/page.template.html`, then run `python3 build.py` to rebuild `public/index.html` (it fills in the payout tables from `curves.py`).
- Preseason data (owners, golfer pool, schedule, purses): `build_state.py` makes `src/seed.json`. The seed is only used the first time, when the database is empty.
- Local testing: `npx wrangler dev --local` plus `node test/mock_espn.mjs`, which runs a fake ESPN feed (switch `test/MODE` between `in` and `post`). Point the page at it with `window.__ESPN_BASE`, as `test/browser_scores.mjs` does.

## Notes

- ESPN's feed is public but unofficial, so ESPN can change it without notice. If it breaks, the site keeps showing the last good scores. The parser is `parseLeaderboard` in `src/page.template.html`. Run `await __fglCheck()` in the browser console on the live site to test it against ESPN's current event.
- Live money is an estimate from each golfer's position, ties, the event's purse, and that type of event's payout split (full-field, Signature with or without a cut, THE PLAYERS, each major, the TOUR Championship). Final results use actual earnings.
