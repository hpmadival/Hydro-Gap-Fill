# Hydro Gap Fill

**Test every method, fill with the best.**

Hydro Gap Fill is a free browser app that fills gaps in daily or monthly streamflow, rainfall and other station records. It does not ask you to guess which method is right. Instead, it hides real values in made-up gaps, fills them with up to 16 methods, and scores each one. Then it fills every real gap with the method that did best for gaps of that length.

It is the gap-filling partner of [Streamflow Lab](https://hpmadival.github.io/Streamflow-Lab/). A record can be sent from Streamflow Lab, filled here, and sent back with one click.

Everything runs in your browser. Your data is never uploaded.

**Open it:** https://hpmadival.github.io/Hydro-Gap-Fill/

## The eight steps

1. **Load your data.** It works directly with India-WRIS and CWC downloads: title lines, station codes, latitude and longitude columns, and hourly readings are all handled.
   - Readings become daily values: averaged for flow, added up for rainfall.
   - A file holding both water level and discharge is split into separate series.
   - Wide files, IMD day-column files and Year/Month/Day columns also work, as CSV or Excel.
   - India-WRIS Excel downloads with a metadata sheet and a data sheet are read as they are. The station name, latitude, longitude and catchment area come from the metadata sheet.
   - When a file holds two data type codes for the same variable (for example QOB and QCO discharge), they become one series. On days with both readings:
     - if they agree within 10%, they are averaged;
     - if one is zero and the other is not, the non-zero value is kept;
     - otherwise the day is left blank to be filled.
   - The unit is read from the file.
   - A folded "How your file should look" box shows each layout and has templates to download.
   - Locations and catchment areas can be loaded from a file or typed in.
2. **Check data quality.** The checks flag:
   - missing-value codes
   - values below or above limits
   - outliers for each month
   - repeated values (a stuck gauge)
   - flow spikes
   - isolated heavy rain
   - for streamflow, a zero in a month when the river is almost never zero. In Indian records such zeros often mean "not observed", so they are removed by default.

   You keep or remove each flagged value.
3. **Find the gaps.** Counts the gaps and sorts them into short, medium, long and very long. Shows the month each missing value falls in.
4. **Neighbour stations.** Ranks the other stations by correlation (in logs for flow). For upstream and downstream gauges it finds the travel time. It also checks consistency with a double mass curve, the Pettitt test and the SNHT.
5. **Choose fill methods.** Tick the methods to compare. Methods that cannot run say why.
6. **Test the methods.** Made-up gaps of each length class are filled by every method and scored with NSE, KGE, NSE of log flow, RMSE, MAE, PBIAS and R² (and wet–dry match for rain). The average of the top three methods is tested too. A split-half check shows whether the 90% ranges really hold 9 out of 10 real values.
7. **Fill the gaps.** "Best from testing" fills each gap with the winning method for its length. If that method cannot fill a day, the next one in the ranking does. Every filled value has a 90% range, set from the 90th percentile of the test errors. If a record is too short to test, a standard order of methods is used, and the app says so.
8. **Download results.**
   - The filled record as CSV, with a flag, the method and the 90% range for every value.
   - Monthly and yearly totals (rainfall) or means, with the share filled and the range.
   - An Excel workbook with gaps, test scores, neighbours and flagged values.
   - A methods paragraph for your report.
   - Buttons to open the filled record in Streamflow Lab, or fill every station at once.

## The fill methods

| Uses | Method | Data |
|---|---|---|
| This station only | Linear interpolation | flow, other |
| | Log-linear interpolation | flow |
| | Smooth curve (PCHIP, Fritsch and Carlson 1980) | flow, other |
| | Recession curve | daily flow |
| | Long-term value for that date | all |
| | Long-term pattern matched to the gap ends (AR(1) bridge) | all |
| Neighbour stations | Normal ratio (Paulhus and Kohler 1952) | flow, rain |
| | Correlation-weighted ratio (Teegavarapu and Chandramouli 2005) | all |
| | Inverse distance (needs locations) | rain, other |
| | Drainage area ratio (needs areas) | flow |
| | Regression with the best neighbour | all |
| | Month-by-month regression | all |
| | Multiple regression, up to 3 neighbours, by IMD season | all |
| | MOVE.1 record extension (Hirsch 1982) | flow, other |
| | Quantile mapping, QPPQ (Hughes and Smakhtin 1996) | all |
| | Analog days (k-nearest neighbours) | all |

Flow regressions are fitted in logs. Duan (1983) smearing corrects the back-transformation.

## Put it on GitHub Pages

1. In the `hydro-gap-fill` repository, **delete the old files** `assets/` and `guide.html` (the guide is now built into each step).
2. Upload everything in this folder: `index.html`, `css/`, `js/`, `examples/`, `README.md`, `LICENSE`, `CITATION.cff` and `.nojekyll`.
3. Pages settings stay as they are. There is no build step.

To try it on your own computer, open a terminal in this folder, run `python -m http.server`, then open `http://localhost:8000`.

For the one-click hand-over with Streamflow Lab, also update `js/app.js` in the `Streamflow-Lab` repository (from the separate Streamflow Lab update). The hand-over works because both apps are on `hpmadival.github.io`, so they share the browser's storage.

## Files

| File | What it holds |
|---|---|
| `index.html` | The page frame and the links to the chart and Excel libraries |
| `css/style.css` | The look. It is the same as Streamflow Lab, plus a few additions. |
| `js/fill.js` | All the calculations (reading files, checks, gaps, the 16 methods, testing, filling), with no page code |
| `js/app.js` | The steps, charts, tables and downloads |
| `examples/` | Made-up example files, including four gauges on one river with a locations file |

The libraries load from public CDNs: Plotly.js 2.35.2 for charts and SheetJS 0.20.3 for Excel files.

## How to cite

> Madival, H. P. (2026). *Hydro Gap Fill: a browser tool that tests gap-filling methods on your own record and fills each gap with the best one.* https://github.com/hpmadival/hydro-gap-fill

## Limits

- Filled values are estimates. Keep the flag column, and say in your report how the gaps were filled.
- Very long gaps are left empty by default. Filling them is record extension from neighbours, which needs care.
- The test scores come from one random set of made-up gaps. Change the random seed and run the test again. If the winner changes, the top methods are about equally good.

## Licence

MIT © 2026 Harshit Prakash Madival
