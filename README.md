# google-fit-daily-sync-in-pulse-artifact

Copies Fitbit / Google Health data into a personal "Pulse Weekly" dashboard every day.

- `pulse-health-sync/`: the two Google Apps Scripts (A reads Google Health, B saves to Drive). Start with `SETUP.md`.
- `pulse-sync-site/`: home page and privacy policy for the Google sign-in app.
- `dashboard/run-ladder.js`: the dashboard's adaptive run-walk logic. An excerpt; it needs the dashboard page to run.
- `food-sync/sync_nutrition.py`: turns Calorie Tracker entries into the dashboard's daily food totals.

This repository is public. Keep keys, client secrets, the Web app URL, date of birth and health data out of it:
fill those in only inside the Apps Script editor.
