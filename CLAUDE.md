# CLAUDE.md — wallrepository-ai/liaoshi-login

## What this repository is

The public GitHub Pages host for the project's connector sign-in pages. It holds
fourteen static HTML files, a README, the folders `pages/` (the project pages) and `toc/` (the tables of contents), generated from the database. No build step, no dependencies, no secrets.

Served at: https://wallrepository-ai.github.io/liaoshi-login/

| File | Purpose |
|------|---------|
| `index.html` | Sign-in page (OAuth authorize); the "Create an account" button sits at the top, above the sign-in form |
| `signup.html` | Account creation |
| `verified.html` | Post-verification landing page |
| `menu.html` | Public "data bits" info menu |
| `connect.html` | Connection guide: sign-in steps, the per-tool permission cards Claude shows, and (task MCI, 2026-11-14) the line a researcher pastes into the chat program's custom instructions to keep web results and pictures out, and (task CVR) the anchored section `#refresh` with the refresh steps for ChatGPT, Claude and Gemini, which the server's stale-list note links to |
| `reset.html` | Password reset, step 1: the address; posts to `/recover` |
| `newpassword.html` | Password reset, step 2: the new password; the reset email's link lands here with a token in the URL fragment; posts to `/password` |
| `privacy.html` | Privacy note linked from sign-up, sign-in and the menu (draft of 2026-10-12, owner to confirm) |
| `maintenance.html` | "Down for maintenance" page, no form (task ALM): the sign-in routes send the browser here in maintenance (`?state=` shows a small administrators' sign-in link) and when an alarm blocked the browser's network (`?k=busy`) |
| `action.html` | Confirmation page of the alarm emails' action links (task ALM): reads `?t=` from `/alarm/link`, its button posts `t` to `/alarm/act`, which answers back with `?done=&result=` |
| `status.html` | Public status page (task DTR): AID's own status from the server's `/status`, and, read by the visitor's browser, the status of Supabase, GitHub, Anthropic and OpenAI; the chatbot guide points researchers here when a tool call gets no answer; a prefilled mail to the researcher mailbox. No form |
| `atlas.html` | Historical atlas view (task HAS, 2026-11-12): `?s=<snippet code>&t=<signature>` (a signed link, valid 14 days) shows a snippet of a historical atlas sheet laid over a satellite map (Leaflet, Esri imagery) with a fade slider (task SSA, 2026-11-26: by default the snippet keeps one readable size on screen at every zoom, pinned at its place, with a 1x/1.5x/2x size button; SSA (2): the map opens further out, so the snippet starts at about 45% of the map's height, the same size "Scale with map" shows in that opening view, and keeps it; "Scale with map" brings back the stretched overlay for alignment checks), the project map pins in the area and the source line; data and a one-hour image link come from the edge function `atlas-view` in `sources`. The chatbot gives the link from `aid_map_note`. No form HAS (13), 2026-11-26, the owner's choice: a snippet whose `location_type` is tribe, people or region is drawn as an oval with a soft white halo, no ring, no dot and no outline, under a centered teal tag that gives the name as printed on the map, its pinyin and the type (`name_printed`, `name_pinyin`, `type_label` from `atlas-view`); `&shape=oval|cloud|soft|tri` is a test switch. |
| `toc/` | Tables of contents of the histories (task HTC, 2026-12-06): `toc/index.html` lists the published histories; for each, `toc/<code>.html` (at a glance), `<code>-story.html` (for newcomers), `<code>-reader.html` (one line per juan) and `<code>-scholar.html` (quick reference with verse codes and printed pages), all printable. `toc.html` and `toc-js.html` (SOC's old pages) now forward to `toc/ls-reader.html` and `toc/js-reader.html`. Generated from the TOC store by `sources/refinement/scripts/build_htc.py --site` (rerun it, `--check` reports drift; never edit by hand). No form |
| `cosmos.html`, `cosmos/` | The sources as a 3D cosmos (task TDA, 2026-12-08): every served work is a galaxy and every satellite source a star cluster, read live from the edge function `tda-feed` in `sources` (catalog metadata, TOC lines and chosen question-and-answer examples only; no sign-in). Free flight with a speed control, more metadata the closer one comes, English and Chinese, optional read-aloud with the browser's own voice. `cosmos/app.js`, `sky.js` and `text.js` are the page's code; `cosmos/three.module.min.js` is the vendored three.js r170 (MIT, `three.LICENSE`). Design: `sources/docs/tda/DESIGN.md`. No form |
| `pda/` | PDA, the field recording app (PhotoDocoApp; task PDA in `sources`, until 2026-12-17 the folder `field-proof/` and the name ZBK FieldBook): an installable offline web app with its own menu pages (`menu.html`, `about.html`, `how-to-use.html`, `install.html`, `privacy.html`, `contact.html`, `versions.html`), separate from the AID pages and not linked from them; trial data only; uploads to the edge function `pda-sync`. Source of truth: `sources/pda/app/` (copy the whole folder from there, never edit here); name and mailbox in `pda-config.js`; `leaflet.js` and `leaflet.css` are the vendored Leaflet 1.9.4 (BSD-2), `geotiff.js` with its license file. No form |
| `pda/weather/` | PDA weather, display experiment (task ZWF in `sources`, 2026-12-19): forecast, sun and moon, work-day chart, own map with wind, climate outlook, season record, Admin sky observations, for ZBK, Ein Gedi and Jerusalem; fetches free data (Open-Meteo and others) straight from the visitor's browser, keeps it on the device; own service worker scoped to the folder, separate from the app's. Source of truth: `sources/pda/tools/weather/` (copy the page files from there, never edit here). No form |
| `field-proof/` | The app's old address: a forwarding page and a service worker that retires the old installed copy (records on the device are kept). Remove once every device has moved (`sources/pda/docs/PDA_FIX_LIST.md`, row 34) |
| `about.html` | Who made the project and whom it thanks (task DVL, 2026-11-23): names, roles, affiliations and thanks only, never an email. Generated from `ops.developers` by `sources/refinement/scripts/build_about_page.py` (rerun it, `--check` reports drift; never edit by hand). Linked from `menu.html`. No form |
| `pages/` | Project pages (task PGS, 2026-12-05): `pages/index.html` lists them, one page each (`pages/juan.html`, the juan note; `pages/references.html`, the reference list). Generated from `public.project_pages` by `sources/refinement/scripts/build_project_pages.py` (rerun it, `--check` reports drift; never edit by hand). The Word file that was in `documents/` until 2026-12-05 is kept in Drive (folder "AID project page originals"). No form |

## The main project is elsewhere

This repo is a small satellite. The actual project is the **private** repository
`wallrepository-ai/sources`: the Liaoshi sources database, its Supabase backend,
the MCP server, and all research code and documentation.

A session started from this repository sees only these HTML files. If the task
touches anything beyond the markup of these pages, attach `wallrepository-ai/sources`
as well and read its `CLAUDE.md`, which carries the project's working norms.

## Why this is a separate public repository

Deliberate, owner-approved on 2026-09-04. Recorded in `sources/docs/ITERATIONS.md`
and `sources/docs/SECURITY_GITHUB.md`. The chain of reasoning:

1. Supabase rewrites HTML to `text/plain` with a sandbox CSP on `*.supabase.co`,
   so the OAuth login page rendered as raw source code when served from there.
2. The pages therefore have to be hosted outside Supabase.
3. GitHub Pages requires a public repository.
4. `sources` is private and must stay private.

So the only public surface is this repo, which contains nothing sensitive. Do not
propose merging it into `sources`, and do not keep a second copy of these files there.

## How these pages are wired up

The Supabase edge function at `sources/supabase/functions/mcp-server/oauth.ts` reads
a `LOGIN_PAGES_URL` secret and issues 302 redirects to the pages here for the
authorize, signup, and welcome steps. The forms post back to the edge function.
OAuth state travels as a query parameter plus a hidden form field, with a cookie fallback.
`index.html` passes the state on to `signup.html` (`?state=`), which returns it in a hidden
`mcp_state` field, so the server can send a researcher who already has an account back to
sign in without a new connection attempt. The sign-in card opens with a "New researcher?"
block whose "Create an account" button is drawn like the sign-in button, then a rule and
the sign-in form under "Already have an account?" (owner request 2026-10-13, after
researchers typed a new address into the sign-in form and were refused); the `invalid`
message says the same. The sign-in page knows four error codes in its
query string (`invalid`, `expired`, `unverified`, `exists`), one notice
(`password_changed`), and prefills the email field from `?email=`; the sign-up page shows
`?notice=check_email` (the notice alone, under the title "Account requested", without the form,
since 2026-10-13) or `?error=<text>` and posts the feedback box as `feedback=yes`, which
the function records on the account's profile row. Password reset: `reset.html` posts the
address to `/recover` and shows `?notice=sent` or `?error=<text>`; Supabase Auth's reset
email links to `newpassword.html` with a one-hour token in the URL fragment (that address is
in the Auth redirect allow list); the page moves the token into a hidden `access_token`
field and posts it with the new password to `/password`, which sends the researcher to the
sign-in page with the notice. Every password field has an eye button that shows the typed
text.

Testing a change to these pages: `python3 refinement/scripts/login_e2e.py pages` in
`sources` renders every page state with screenshots, and `start` plus `finish` run the
whole procedure (account, email, verification, OAuth sign-in, MCP call, cleanup). The
procedure and its record: `sources/docs/LOGIN_TEST_PROCEDURE.md`.

Consequences for anyone editing these files:

- A change to a form field name or a form action can break the live OAuth flow.
  Check `oauth.ts` in `sources` before renaming anything in a form.
- Validation rules here must match what the edge function accepts. A stricter rule
  in the HTML silently rejects input the server would have allowed.
- Pushing to `main` deploys to the live site immediately. Finished work merges at
  once without owner review (owner, 2026-09-27), with one gate: a change to a form
  field name, a form action or a validation rule merges only together with the
  matching change in `oauth.ts` in `sources`, because the two must agree or login
  breaks. Tell the owner in the next report what changed on the live site.

## Working norms

The owner does not write code. Explain changes in plain language and say what the
visible effect will be. The full working norms live in `sources/CLAUDE.md`; they
apply here too.

Text style for anything committed here: American spelling, no em dashes in prose,
continuous paragraphs.

## Security

This repository is public. Never add a key, token, password, Supabase service role
credential, or private URL. The connector URL is public by design; nothing else is.

## The project's name

The project's name is a variable, the row `public.project_identity` in the database (task PNV in `sources`). On these pages every name sits in a marked element, for example `<span data-name="short">AID</span>`, and every `<title>` carries its pattern (`data-tpl="Sign in: {short}"`); the text inside is real, so the pages work without JavaScript. Never type the name by hand outside a mark. To change the name: change the row, then from `sources` run `python3 refinement/scripts/project_name.py sync` (it rewrites the marks and the public document's banner) and `check` (must print OK), then commit both repositories. Frozen identifiers that embed the old name (this repository's own name and address, the ticket prefix, the mailbox) do not follow the variable.
