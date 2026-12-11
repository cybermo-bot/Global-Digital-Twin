# Not built from the original brief

- **Promo video and 4K backup recording.** Not made. The guided tour is ready to be recorded.
- **Visual review loop and screenshots** (`docs/visual-review.md`, `docs/screenshots`). The headless browser could not be installed here, so no screenshot was taken and no scale was scored.
- **Playwright end-to-end tests.** Not written for the same reason. The model, within-host, nervous system and explainer tests run with Vitest.
- **Equine serology target** for calibration. No regional equine serology data was found, so the horse output is not checked against anything.
- **Telling outbreak years from quiet years.** The calibrated model gets the size and timing of a regional season right but gives quiet years as many cases as outbreak years. The likely cause sits outside the region; see `docs/calibration.md`.
- **Hard offline test and performance numbers** (start under 5 seconds, 30 fps with 100k agents). The build is a static folder and the data bundle is checked at boot, but both need a real machine to measure.
