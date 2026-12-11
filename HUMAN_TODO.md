# Things only you can do or decide

## To decide

- **The four questions from the start of this round** are still open: what the twin is for and by when, what "global" should mean (a world view of West Nile, more diseases, or the planet scale as it is now), whether the nervous system twin should stay healthy by default and show West Nile damage only in infected people (as built), and that pushing to the branch `claude/nervous-system-twin` is fine (nothing went to main).
- **The default season looks small.** With the calibrated model, the default seed gives 4 reported cases in 2018 in the region, which matches reality but makes a quiet demo. Seeds 7 and 1234 give 16 and 14. Choose whether the app should open on a fuller season (add `?seed=7` to the address, or change the default in `src/boot.ts`), knowing that it would be picking a run, not showing a forecast.
- **GBIF bird records**: 294 of the 6097 records used for the bird layer are under CC BY-NC 4.0. That is fine for a student or academic project. If Sentinel is ever used commercially, drop those records and rebuild with `data-pipeline/11_birds.py`.
- **Landing page author line**: `landing/index.html` has no name or affiliation. Add yours if you want it on the poster link.

## To check

- **Visuals**: I could not take screenshots from this environment (the headless browser download is blocked), so no scale has had the visual review the original brief asks for. Please run `npm run dev`, go through the five scales and the guided tour (D), and note anything that looks off. The Rocketbox people and animals are the first thing to check: their orientation in the village was set from the files, not seen.
- **Three references** in `data/neuro-parameters.json` have no DOI or URL because they predate DOIs or are conference work: Jasper 1958 (10-20 system), Sweeney 1987 (axon model) and Parsons 2019 (EEG in West Nile disease). The values were read from the papers, but the citations need a check by hand.
- **Playwright tests** (`npm run e2e`) were not run for the same reason as the screenshots.

## To run on your machine

- **Claude for Ask Sentinel**: before `npm run demo`, sign in once with `ant auth login   # or set ANTHROPIC_API_KEY`. If Claude Code warns that its own `/login` is expiring or has ended, run `/login` first, or it can switch to this sign-in without asking and bill the Console organization. Without either, Ask Sentinel uses its offline explainer.
- **Sharper clouds**: the planet uses NASA's 2048 px Blue Marble cloud composite. A larger version is on the NASA Earth Observatory site and could not be downloaded from here. Put it in `public/data/planet/` and update `data-pipeline/10_planet.py` if you want it.
- **Promo video and 4K backup recording**: not made. The guided tour (D) runs for about five minutes and is the thing to record.
