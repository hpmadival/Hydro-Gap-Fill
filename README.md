# Hydro Gap Fill

A free browser tool to **quality-check** and **fill gaps** in daily or monthly rainfall, streamflow and other station records using statistical methods. It reads IMD, India-WRIS and CWC files directly.

**Open it:** https://hpmadival.github.io/hydro-gap-fill/

Your data never leaves your computer. Everything runs in the browser; there is nothing to install.

## What it does

1. **Load data.** Load wide, long (India-WRIS and CWC), IMD day-column or monthly files, as CSV or Excel. Several readings in one day are combined. A grid shows how much data each station has in each year.
2. **Check values.** Editable rules check for:
   - missing codes
   - values below the lowest or above the highest limit
   - outliers for each calendar month (robust median/MAD)
   - repeated values
   - flow spikes
   - isolated heavy rain

   Every flagged value can be kept or removed one by one.
3. **Consistency.** The double mass curve, and the Pettitt and SNHT break tests, compare each station with a median reference built from its neighbours. These are checks only; no data are changed.
4. **Fill gaps.** Methods: normal ratio, regression with the best neighbour, inverse distance weighting, linear interpolation, long-term average, or an automatic chain of these. "Do not fill" rules cover long gaps and years with too little data. The series plot zooms when you drag across it.
5. **Test methods.** It hides real values, fills them with each method and scores the result (RMSE, MAE, NSE, PBIAS, wet–dry match), so you can choose a method and justify it.
6. **Download:**
   - the filled data
   - a flag letter for every value
   - monthly and yearly totals
   - the quality report
   - the reviewed flags list
   - consistency and method-test results
   - a ready methods paragraph

## Try it

Use the example buttons on the first step. The `examples/` folder holds the same **synthetic** files with planted errors:

| File | What it is |
|---|---|
| `example-daily-rainfall.csv` | 5 stations, 2001–2012. Station D reads about 28% lower from 2008, to show the consistency tests. |
| `example-daily-streamflow.csv` | 3 gauges on one river, 2003–2013 |
| `example-monthly-rainfall.csv` | Monthly totals of the rainfall example |
| `example-imd-day-columns.csv` | One station in the IMD layout (year, month, days 1–31) |
| `example-station-locations.csv` | Locations for inverse distance filling |

## Files

| File | What it is |
|---|---|
| `index.html` | The tool |
| `guide.html` | Plain-language guide: checks, tests, filling methods, outputs, good practice, references |
| `assets/app.js` | Tool logic |
| `assets/common.js` | Shared helpers (file reading, statistics, charts, downloads) |
| `assets/style.css` | Look and layout |

## Publish on GitHub Pages

1. Create a public repository named `hydro-gap-fill` and upload these files (keep the folders).
2. Open **Settings → Pages**, choose **Deploy from a branch**, then `main` and `/ (root)`, and save.
3. The site will be at `https://<your-user-name>.github.io/hydro-gap-fill/`.

Opening `index.html` straight from your computer also works. Reading Excel files needs an internet connection, because the Excel reader loads from a CDN.

## How to cite

> Madival, H. P. (2026). *Hydro Gap Fill: a browser tool for quality checking and filling gaps in rainfall and streamflow records.* https://github.com/hpmadival/hydro-gap-fill

## Licence

MIT © 2026 Harshit Prakash Madival
