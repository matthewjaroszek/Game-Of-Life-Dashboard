# Game of Life Census dashboard

One-page dashboard: filter by board size and density, see how runs settle, and browse the objects they leave behind.

```
dashboard/
  prep_data.py      turns the cleaned census tables into the small files the site loads
  site/             the website (plain HTML/CSS/JS, no build step) -- this folder is what gets hosted
    data/           written by prep_data.py
```

## 1. Make the data

From the repo root:

```sh
python3 data/clean_data.py         # writes data/massive_random/clean/
python3 dashboard/prep_data.py     # writes dashboard/site/data/
```

`prep_data.py` reads `data/massive_random/clean/` by default. Settings at the top of the file:

| Setting | What it does |
|---|---|
| `INPUT_DIR` | folder with runs, initial_boards, objects, run_objects (.parquet / .csv.gz / .csv) |
| `TITLE`, `AUTHORS` | text in the top bar |
| `DROP_END_TYPES` | settle types removed (default timeout, growth) |
| `DENSITY_RANGE` | realized density kept, also the density slider range |
| `SIZE_RANGE` | sizes kept (`None` = all) |
| `MIN_RUN_PCT` | objects found in fewer than this % of runs are left out of the site |
| `SETTLE_COLORS` | settle type colors; stacking and legend order is alphabetical, like the plots |

Re-run it whenever the data changes. Files over 20 MB are split automatically (Cloudflare Pages allows 25 MiB per file).

Display settings (number of bars, heatmap bins, min runs per heatmap cell, animation speed, thumbnail size) are at the top of `site/js/app.js`.

## 2. Look at it locally

Browsers block data files when `index.html` is opened straight from disk, so serve it:

```sh
cd dashboard/site
python3 -m http.server 8000
```

Open http://localhost:8000.

## 3. Put it online (Cloudflare Pages)

Any one of these:

**Drag and drop (easiest).** Cloudflare dashboard → Workers & Pages → Create application → Get started → Drag and drop your files. Name the project, drag in the `dashboard/site` folder, Deploy. It is served at `<project-name>.pages.dev`. To update, open the project → Create deployment → drag the folder again.

**Wrangler (from the terminal).**

```sh
npx wrangler login
npx wrangler pages project create          # once; pick a name, production branch main
npx wrangler pages deploy dashboard/site --project-name <project-name>
```

**Git (auto-deploy on push).** Workers & Pages → Create → Pages → Connect to Git → pick the repo. Framework preset: None. Build command: leave empty. Build output directory: `dashboard/site`. This needs `dashboard/site/data/` committed (about 15–20 MB for a million runs, fine for GitHub).

Nothing on the site needs a server or keys; it is all static files.
