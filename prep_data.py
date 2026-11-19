"""Build the small files the dashboard needs from the census tables.

    python3 prep_data.py

Reads runs, initial_boards, objects and run_objects (.parquet, .csv.gz or .csv) from INPUT_DIR and writes
everything the website loads into site/data/. Re-run it whenever the data changes.

Output (all in site/data/):
  meta.json        title, names, settle types + colors, filter ranges, list of data files
  runs_<k>.csv     one row per run: size, realized density, settle type (index), settle gen; sorted by gen
  grid_<k>.csv     per (size, density bin, object): runs containing it, total count (ships: remained + escaped)
  cells.csv        per (size, density bin): total objects left (all objects, including hidden ones)
  objects.csv      one row per shown object: shape stats, oriented RLE, overall totals
Large files are split into parts under MAX_FILE_MB (Cloudflare Pages allows 25 MiB per file).
"""
import json
from pathlib import Path

import numpy as np
import pandas as pd

# ---------------------------------------------------------------- settings (change these)
HERE = Path(__file__).resolve().parent
INPUT_DIR = HERE / "clean"  # output folder of data/clean_data.py
OUTPUT_DIR = HERE / "data"

TITLE = "Game of Life Census"
AUTHORS = "Matthew & Elijah"                                # e.g. "Matthew J. · Partner Name"; shown in the top bar

SETTLE_COL = None                           # None = use "settle_type" if present, else "end_type"
DROP_END_TYPES = ["timeout", "growth"]      # removed before anything else
DENSITY_RANGE = (0.10, 0.90)                # realized density kept; also the density slider's range
SIZE_RANGE = None                           # e.g. (4, 32); None = whatever is in the data
DENSITY_STEP = 0.01                          # density slider step = object grid resolution

MIN_RUN_PCT = 0                             # hide objects found in fewer than this % of all runs

SETTLE_COLORS = {                           # also sets the stacking / legend order (sorted, like the plots)
    "extinct": "#E6194B",
    "oscillating": "#4363D8",
    "oscillating+ships": "#3CB44B",
    "ships_only": "#F58231",
    "still": "#911EB4",
    "still+ships": "#42D4F4",
}

MAX_FILE_MB = 20                            # split output files bigger than this


# ---------------------------------------------------------------- reading
def read_table(name):
    for ext, reader in ((".parquet", pd.read_parquet), (".csv.gz", pd.read_csv), (".csv", pd.read_csv)):
        p = INPUT_DIR / f"{name}{ext}"
        if p.exists():
            print(f"reading {p.name}")
            return reader(p)
    raise FileNotFoundError(f"no {name}.parquet / .csv.gz / .csv in {INPUT_DIR}")


def write_parts(df, stem, float_fmt=None):
    """Write df as stem_0.csv, stem_1.csv, ... each under MAX_FILE_MB. Returns the file names."""
    for old in OUTPUT_DIR.glob(f"{stem}_*.csv"):
        old.unlink()
    text = df.to_csv(index=False, float_format=float_fmt)
    header, body = text.split("\n", 1)
    limit = int(MAX_FILE_MB * 1024 * 1024)
    names, start, k = [], 0, 0
    while start < len(body):
        end = min(start + limit, len(body))
        if end < len(body):
            end = body.rindex("\n", start, end) + 1
        name = f"{stem}_{k}.csv"
        (OUTPUT_DIR / name).write_text(header + "\n" + body[start:end])
        names.append(name)
        start, k = end, k + 1
    if not names:
        (OUTPUT_DIR / f"{stem}_0.csv").write_text(header + "\n")
        names = [f"{stem}_0.csv"]
    return names


# ---------------------------------------------------------------- tiny Life engine (for orienting ships)
def parse_rle(body):
    rows, row, n = [], [], ""
    for ch in str(body).strip():
        if ch.isdigit():
            n += ch
            continue
        k = int(n) if n else 1
        n = ""
        if ch == "b":
            row += [0] * k
        elif ch == "o":
            row += [1] * k
        elif ch == "$":
            rows.append(row)
            rows += [[]] * (k - 1)
            row = []
        elif ch == "!":
            break
    rows.append(row)
    w = max((len(r) for r in rows), default=0)
    return np.array([r + [0] * (w - len(r)) for r in rows], dtype=np.uint8).reshape(len(rows), w)


def to_rle(a):
    ys, xs = np.nonzero(a)
    if len(ys) == 0:
        return "!"
    a = a[ys.min():ys.max() + 1, xs.min():xs.max() + 1]
    out = []
    for r in a:
        s, i = "", 0
        while i < len(r):
            j = i
            while j < len(r) and r[j] == r[i]:
                j += 1
            if r[i] or j < len(r):
                s += (str(j - i) if j - i > 1 else "") + ("o" if r[i] else "b")
            i = j
        out.append(s)
    return "$".join(out) + "!"


def step(a):
    n = sum(np.roll(np.roll(a, dy, 0), dx, 1) for dy in (-1, 0, 1) for dx in (-1, 0, 1)) - a
    return ((n == 3) | ((a == 1) & (n == 2))).astype(np.uint8)


def displacement(a, period):
    """(dx, dy) moved after one period, screen coords (y grows downward)."""
    pad = period + 4
    b = np.pad(a, pad)
    y0, x0 = [v.min() for v in np.nonzero(b)]
    for _ in range(period):
        b = step(b)
    ys, xs = np.nonzero(b)
    if len(ys) == 0:
        return 0, 0
    return int(xs.min() - x0), int(ys.min() - y0)


def orient_ship(rle, period):
    """Rotate/flip so diagonal ships move up-right and orthogonal ships move right."""
    a = parse_rle(rle)
    if a.size == 0 or period < 1:
        return rle
    for t in [a, np.rot90(a, 1), np.rot90(a, 2), np.rot90(a, 3),
              a[:, ::-1], np.rot90(a[:, ::-1], 1), np.rot90(a[:, ::-1], 2), np.rot90(a[:, ::-1], 3)]:
        dx, dy = displacement(t, period)
        if dx > 0 and dy <= 0 and dx >= -dy:     # right, or up-right, never more up than right
            return to_rle(t)
    return rle


# ---------------------------------------------------------------- main
def main():
    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
    runs = read_table("runs")
    boards = read_table("initial_boards")
    objects = read_table("objects")
    ro = read_table("run_objects")

    # ---- runs
    col = SETTLE_COL or ("settle_type" if "settle_type" in runs else "end_type")
    n0 = len(runs)
    runs = runs[~runs[col].isin(DROP_END_TYPES)]
    unknown = ~runs[col].isin(SETTLE_COLORS)
    if unknown.any():
        print(f"dropping {unknown.sum():,} runs with settle types not in SETTLE_COLORS: "
              f"{sorted(runs.loc[unknown, col].unique())}")
        runs = runs[~unknown]

    if "realized_density" not in runs:
        runs = runs.merge(boards[["board_id", "realized_density"]], on="board_id", how="inner")
    runs = runs[runs["realized_density"].between(*DENSITY_RANGE)]
    if SIZE_RANGE:
        runs = runs[runs["size"].between(*SIZE_RANGE)]
    runs = runs[runs["settle_gen"].notna()]
    print(f"runs kept: {len(runs):,} of {n0:,}")

    types = sorted(SETTLE_COLORS)
    nbins = int(round((DENSITY_RANGE[1] - DENSITY_RANGE[0]) / DENSITY_STEP))
    d = runs["realized_density"].to_numpy(float)
    dbin = np.clip(np.floor((d - DENSITY_RANGE[0]) / DENSITY_STEP + 1e-9), 0, nbins - 1).astype(int)
    runs = runs.assign(dbin=dbin)

    out_runs = pd.DataFrame({
        "s": runs["size"].astype(int),
        "d": runs["realized_density"].round(4),
        "t": runs[col].map({t: i for i, t in enumerate(types)}).astype(int),
        "g": runs["settle_gen"].astype(int),
    }).sort_values("g", kind="stable")
    run_files = write_parts(out_runs, "runs", float_fmt="%.4g")

    # ---- objects per run (ships: remained + escaped combined)
    ro = ro[ro["run_id"].isin(runs["run_id"])]
    per_run = ro.groupby(["run_id", "apgcode"], as_index=False)["count"].sum()
    per_run = per_run.merge(runs[["run_id", "size", "dbin"]], on="run_id")

    cells = (per_run.groupby(["size", "dbin"], as_index=False)["count"].sum()
             .rename(columns={"size": "s", "dbin": "d", "count": "objs"}))
    cells.to_csv(OUTPUT_DIR / "cells.csv", index=False)

    n_runs = len(runs)
    totals = per_run.groupby("apgcode").agg(runs=("run_id", "size"), count=("count", "sum"))
    fates = ro.pivot_table(index="apgcode", columns="fate", values="count", aggfunc="sum", fill_value=0)
    totals["remained"] = fates.get("remained", 0)
    totals["escaped"] = fates.get("escaped", 0)
    totals = totals.fillna(0)
    totals["pct"] = totals["runs"] / max(n_runs, 1) * 100
    shown = totals[totals["pct"] >= MIN_RUN_PCT].sort_values(["runs", "count"], ascending=False)
    print(f"objects shown: {len(shown):,} of {len(totals):,} (MIN_RUN_PCT = {MIN_RUN_PCT}%)")

    obj = objects.drop_duplicates("apgcode").set_index("apgcode").loc[shown.index].reset_index()
    obj["rle"] = [orient_ship(r, int(p)) if k == "ship" else r
                  for r, p, k in zip(obj["rle"], obj["period"], obj["kind"])]
    obj = obj.assign(i=np.arange(len(obj)), runs=shown["runs"].values, count=shown["count"].values,
                     remained=shown["remained"].values.astype(int), escaped=shown["escaped"].values.astype(int))
    obj = obj[["i", "apgcode", "kind", "period", "dx", "dy", "speed", "direction", "min_pop", "max_pop",
               "bbox_w", "bbox_h", "runs", "count", "remained", "escaped", "rle"]]
    obj.to_csv(OUTPUT_DIR / "objects.csv", index=False)

    idx = dict(zip(obj["apgcode"], obj["i"]))
    g = per_run[per_run["apgcode"].isin(idx)]
    grid = (g.assign(o=g["apgcode"].map(idx))
            .groupby(["size", "dbin", "o"], as_index=False)
            .agg(r=("run_id", "size"), c=("count", "sum"))
            .rename(columns={"size": "s", "dbin": "d"}))
    grid_files = write_parts(grid, "grid")

    sizes = runs["size"].astype(int)
    meta = {
        "title": TITLE,
        "authors": AUTHORS,
        "settle_types": types,
        "settle_colors": [SETTLE_COLORS[t] for t in types],
        "size_min": int(sizes.min()) if len(sizes) else 0,
        "size_max": int(sizes.max()) if len(sizes) else 0,
        "density_min": DENSITY_RANGE[0],
        "density_max": DENSITY_RANGE[1],
        "density_step": DENSITY_STEP,
        "density_bins": nbins,
        "n_runs": n_runs,
        "n_objects": len(obj),
        "min_run_pct": MIN_RUN_PCT,
        "run_files": run_files,
        "grid_files": grid_files,
    }
    (OUTPUT_DIR / "meta.json").write_text(json.dumps(meta, indent=2))
    for p in sorted(OUTPUT_DIR.iterdir()):
        print(f"  {p.name:16s} {p.stat().st_size / 1e6:7.2f} MB")
    print(f"done -> {OUTPUT_DIR}")


if __name__ == "__main__":
    main()
