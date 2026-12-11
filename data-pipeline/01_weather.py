"""Step 01: daily weather 2005 to present from the Open-Meteo historical archive.

Temperature (mean, min, max) and relative humidity come from ERA5-Land
(models=era5_land, 0.1 deg). Open-Meteo returns null precipitation for
ERA5-Land, so daily precipitation is taken from ERA5 (models=era5, 0.25 deg),
the same ECMWF reanalysis family. If ERA5-Land fails for a point the script
falls back to best_match and records it.

elevation=nan disables Open-Meteo's statistical downscaling, so the values are
the raw reanalysis grid-cell values and the returned elevation is the model
grid-cell elevation (needed for the lapse-rate correction in the model).

Outputs: public/data/region/weather/<year>.json, index.json.
Also a NASA POWER cross-check for one point and one year (cache/work).
"""
import datetime as dt
import time

import numpy as np

from common import (CACHE, PUBLIC, WORK, RETRIEVED, http_json, log, write_json, read_json,
                    upsert_dataset, record_status, rel_public, dec_list)

API = "https://archive-api.open-meteo.com/v1/archive"
START = "2005-01-01"
TODAY = dt.date(2026, 11, 21)
END_REQ = TODAY.isoformat()
TZ = "Africa/Tunis"
SLEEP = 75  # seconds between full-range calls (Open-Meteo weights long ranges)

# Candidate points: coordinates of OSM place nodes (Overpass, 2026-11-21) or
# region.json landmarks. Points that fall in the same ERA5-Land cell are merged.
CANDIDATES = [
    ("bizerte", "Bizerte", 9.871, 37.272),
    ("menzel_jemil", "Menzel Jemil", 9.913, 37.239),
    ("menzel_bourguiba", "Menzel Bourguiba", 9.793, 37.155),
    ("tinja", "Tinja", 9.771, 37.164),
    ("ichkeul", "Lake Ichkeul", 9.670, 37.160),
    ("mateur", "Mateur", 9.668, 37.039),
    ("ghezala", "Ghezala", 9.535, 37.084),
    ("teskraya", "Teskraya", 9.557, 37.207),
    ("el_arima", "El Arima", 9.603, 36.992),
    ("ghar_el_melh", "Ghar el Melh", 10.192, 37.170),
    ("ras_jebel", "Ras Jebel", 10.125, 37.215),
    ("el_alia", "El Alia", 10.034, 37.169),
    ("utique", "Utique", 10.058, 37.055),
    ("kalaat_el_andalous", "Kalaat el Andalous", 10.118, 37.063),
    ("raoued", "Raoued", 10.189, 36.954),
    ("sidi_thabet", "Sidi Thabet", 10.042, 36.909),
    ("ariana", "Ariana", 10.188, 36.859),
    ("tunis", "Tunis", 10.186, 36.800),
    ("la_marsa", "La Marsa", 10.328, 36.879),
    ("ben_arous", "Ben Arous", 10.225, 36.752),
    ("mornag", "Mornag", 10.290, 36.681),
    ("tebourba", "Tebourba", 9.841, 36.830),
    ("djedeida", "Djedeida", 9.935, 36.849),
    ("chouigui", "Chouigui", 9.802, 36.879),
    ("medjez_el_bab", "Medjez el Bab", 9.617, 36.647),
    ("borj_el_amri", "Borj el Amri", 9.883, 36.713),
    ("djebel_oust", "Djebel Oust", 10.061, 36.555),
    ("soliman", "Soliman", 10.487, 36.694),
    ("grombalia", "Grombalia", 10.499, 36.598),
    ("testour", "Testour", 9.442, 36.552),
    ("oued_zarga", "Oued Zarga", 9.440, 36.667),
    ("ain_ghellal", "Ain Ghellal", 9.874, 37.031),
    ("el_mabtouh", "El Mabtouh", 9.957, 36.976),
]

TVARS = ["temperature_2m_mean", "temperature_2m_min", "temperature_2m_max", "relative_humidity_2m_mean"]
CACHE_W = CACHE / "weather"
OUT = PUBLIC / "region" / "weather"


def params(lat, lon, model, daily, start, end):
    return {"latitude": f"{lat:.4f}", "longitude": f"{lon:.4f}", "start_date": start, "end_date": end,
            "daily": ",".join(daily), "models": model, "timezone": TZ, "elevation": "nan"}


_last_call = [0.0]


def fetch(pid, lat, lon, model, daily, start=START, end=END_REQ, tag="full", pause=SLEEP):
    cache = CACHE_W / (f"{pid}_{model}_{tag}.json" if tag == "probe" else f"{pid}_{model}_{tag}_{lat:.3f}_{lon:.3f}.json")
    if cache.exists():
        return read_json(cache)
    wait = pause - (time.time() - _last_call[0])
    if wait > 0:
        time.sleep(wait)
    log(f"  fetch {pid} {model} {tag}")
    d = http_json(API, cache_path=cache, params=params(lat, lon, model, daily, start, end), timeout=180,
                  retries=6, backoff=60)
    _last_call[0] = time.time()
    return d


def sane_temps(d):
    """Return (ok, reason) for an ERA5-Land daily response."""
    dd = d.get("daily", {})
    tm = np.array([np.nan if v is None else v for v in dd.get("temperature_2m_mean", [])], float)
    tn = np.array([np.nan if v is None else v for v in dd.get("temperature_2m_min", [])], float)
    tx = np.array([np.nan if v is None else v for v in dd.get("temperature_2m_max", [])], float)
    rh = np.array([np.nan if v is None else v for v in dd.get("relative_humidity_2m_mean", [])], float)
    if tm.size == 0 or np.isfinite(tm).mean() < 0.9:
        return False, "too many missing temperatures"
    f = np.isfinite(tm) & np.isfinite(tn) & np.isfinite(tx)
    if np.nanmin(tm) < -15 or np.nanmax(tm) > 45:
        return False, f"implausible tmean range {np.nanmin(tm)}..{np.nanmax(tm)}"
    if (tn[f] > tm[f] + 0.05).mean() > 0.01 or (tx[f] < tm[f] - 0.05).mean() > 0.01:
        return False, "tmin/tmax inconsistent with tmean"
    if np.isfinite(rh).any() and (np.nanmin(rh) < 0 or np.nanmax(rh) > 100):
        return False, "RH outside 0..100"
    mean_annual = np.nanmean(tm)
    if not (12 <= mean_annual <= 24):
        return False, f"implausible long-term mean {mean_annual:.1f}"
    return True, "ok"


def arr(d, var):
    return np.array([np.nan if v is None else v for v in d["daily"][var]], float)


def main():
    CACHE_W.mkdir(parents=True, exist_ok=True)
    OUT.mkdir(parents=True, exist_ok=True)

    # 1) cheap probe calls to learn which ERA5-Land cell each candidate maps to
    cells = {}
    probes = []
    nudged = {}
    for pid, name, lon, lat in CANDIDATES:
        d = fetch(pid, lat, lon, "era5_land", ["temperature_2m_mean"], "2020-01-01", "2020-01-02",
                  tag="probe", pause=1.5)
        if any(v is None for v in d["daily"]["temperature_2m_mean"]):
            # ERA5-Land has no values over cells it treats as water (land
            # fraction below 0.5). Try the 8 neighbouring 0.1 deg cells and keep
            # the valid one nearest to the requested place.
            best = None
            for dla in (-0.1, 0.0, 0.1):
                for dlo in (-0.1, 0.0, 0.1):
                    if dla == 0 and dlo == 0:
                        continue
                    qlat, qlon = round(d["latitude"] + dla, 2), round(d["longitude"] + dlo, 2)
                    dn = fetch(f"{pid}_n{dla:+.1f}{dlo:+.1f}", qlat, qlon, "era5_land", ["temperature_2m_mean"],
                               "2020-01-01", "2020-01-02", tag="probe", pause=1.5)
                    if any(v is None for v in dn["daily"]["temperature_2m_mean"]):
                        continue
                    dist = ((dn["latitude"] - lat) ** 2 + ((dn["longitude"] - lon) * 0.8) ** 2) ** 0.5
                    if best is None or dist < best[0]:
                        best = (dist, qlat, qlon, dn)
            if best is None:
                log(f"  {pid}: no valid ERA5-Land cell nearby, dropped")
                continue
            log(f"  {pid}: ERA5-Land cell {d['latitude']:.2f},{d['longitude']:.2f} is water; using "
                f"{best[3]['latitude']:.2f},{best[3]['longitude']:.2f}")
            nudged[pid] = {"from": [round(d["longitude"], 3), round(d["latitude"], 3)],
                           "to": [round(best[3]["longitude"], 3), round(best[3]["latitude"], 3)]}
            d = best[3]
            lat, lon = best[1], best[2]
        key = (round(d["latitude"], 3), round(d["longitude"], 3))
        probes.append((pid, name, lon, lat, d))
        cells.setdefault(key, []).append(pid)
    points = []
    seen = set()
    for pid, name, lon, lat, d in probes:
        key = (round(d["latitude"], 3), round(d["longitude"], 3))
        if key in seen:
            continue
        seen.add(key)
        merged = [p for p in cells[key] if p != pid]
        pt = {"id": pid, "name": name, "requestLon": lon, "requestLat": lat,
              "lon": round(d["longitude"], 4), "lat": round(d["latitude"], 4),
              "elevation": d["elevation"], "mergedWith": merged}
        if pid in nudged:
            pt["movedFromWaterCell"] = nudged[pid]
        points.append(pt)
    log(f"{len(CANDIDATES)} candidates -> {len(points)} distinct ERA5-Land cells")

    # 2) full-range fetches
    fallback = {}
    for p in points:
        d = fetch(p["id"], p["requestLat"], p["requestLon"], "era5_land", TVARS)
        ok, why = sane_temps(d)
        p["tempModel"] = "era5_land"
        if not ok:
            log(f"  era5_land not sane for {p['id']}: {why}; falling back to best_match")
            fallback[p["id"]] = why
            d = fetch(p["id"], p["requestLat"], p["requestLon"], "best_match", TVARS)
            p["tempModel"] = "best_match"
        p["_t"] = d
        dp = fetch(p["id"], p["requestLat"], p["requestLon"], "era5", ["precipitation_sum"])
        p["_p"] = dp
        p["precipLon"] = round(dp["longitude"], 4)
        p["precipLat"] = round(dp["latitude"], 4)
        p["precipModel"] = "era5"
        p["precipGridElevation"] = dp["elevation"]

    # 3) align to a common daily axis and find the last date with data at all points
    times = points[0]["_t"]["daily"]["time"]
    for p in points:
        assert p["_t"]["daily"]["time"] == times, p["id"]
        assert p["_p"]["daily"]["time"] == times, p["id"]
    dates = np.array([dt.date.fromisoformat(t) for t in times])
    V = {
        "tmean": np.array([arr(p["_t"], "temperature_2m_mean") for p in points]),
        "tmin": np.array([arr(p["_t"], "temperature_2m_min") for p in points]),
        "tmax": np.array([arr(p["_t"], "temperature_2m_max") for p in points]),
        "rh": np.array([arr(p["_t"], "relative_humidity_2m_mean") for p in points]),
        "precip": np.array([arr(p["_p"], "precipitation_sum") for p in points]),
    }
    allok = np.ones(len(dates), bool)
    for k, a in V.items():
        allok &= np.isfinite(a).all(axis=0)
    last_idx = int(np.where(allok)[0].max())
    last_date = dates[last_idx]
    log(f"last date with complete data at all points: {last_date}")
    dates = dates[: last_idx + 1]
    for k in V:
        V[k] = V[k][:, : last_idx + 1]

    pts_out = [{k: v for k, v in p.items() if not k.startswith("_")} for p in points]

    # 4) per-year files and summaries
    years = sorted({d.year for d in dates})
    index = {"source": "open-meteo-archive", "retrieved": RETRIEVED, "firstDate": str(dates[0]),
             "lastDate": str(last_date), "timezone": TZ, "points": pts_out,
             "vars": {"tmean": "degC daily mean 2 m air temperature (ERA5-Land)",
                      "tmin": "degC daily minimum (ERA5-Land)", "tmax": "degC daily maximum (ERA5-Land)",
                      "precip": "mm/day precipitation sum (ERA5 0.25 deg; ERA5-Land precipitation is not served by Open-Meteo)",
                      "rh": "percent daily mean 2 m relative humidity (ERA5-Land)"},
             "summaryDefinitions": {
                 "springT": "mean over points of Mar-May daily tmean (degC)",
                 "summerT": "mean over points of Jun-Aug daily tmean (degC)",
                 "autumnT": "mean over points of Sep-Nov daily tmean (degC)",
                 "annualRain": "mean over points of Jan-Dec precipitation total (mm)",
                 "winterRain": "Jan-Feb plus Dec of the same calendar year (mm)",
                 "springRain": "Mar-May (mm)", "summerRain": "Jun-Aug (mm)", "autumnRain": "Sep-Nov (mm)",
                 "complete": "true when every month of the season or year has data"},
             "years": []}
    months = np.array([d.month for d in dates])
    yrs = np.array([d.year for d in dates])
    for y in years:
        m = yrs == y
        ydates = dates[m]
        obj = {"source": "open-meteo-archive", "model": "era5_land", "precipModel": "era5",
               "start": str(ydates[0]), "end": str(ydates[-1]), "nDays": int(m.sum()),
               "timezone": TZ, "points": [{"id": p["id"], "lon": p["lon"], "lat": p["lat"],
                                           "elevation": p["elevation"]} for p in pts_out],
               "vars": {}}
        for k in ["tmean", "tmin", "tmax", "precip", "rh"]:
            digits = 0 if k == "rh" else 1
            obj["vars"][k] = [dec_list(row, digits) for row in V[k][:, m]]
        if any(p["tempModel"] != "era5_land" for p in pts_out):
            obj["model"] = "era5_land (best_match fallback at: " + ",".join(
                p["id"] for p in pts_out if p["tempModel"] != "era5_land") + ")"
        write_json(OUT / f"{y}.json", obj)

        def seas(mm, var, how):
            sel = m & np.isin(months, mm)
            have = set(months[sel])
            complete = set(mm) <= have and all(
                (sel & (months == q)).sum() >= 28 for q in mm)
            if not sel.any():
                return None, False
            a = V[var][:, sel]
            v = np.nanmean(a) if how == "mean" else np.nanmean(np.nansum(a, axis=1))
            return round(float(v), 2 if how == "mean" else 1), bool(complete)
        s = {"year": int(y), "start": str(ydates[0]), "end": str(ydates[-1]), "nDays": int(m.sum())}
        for nm, mm in [("spring", [3, 4, 5]), ("summer", [6, 7, 8]), ("autumn", [9, 10, 11])]:
            s[nm + "T"], s[nm + "Complete"] = seas(mm, "tmean", "mean")
        for nm, mm in [("annual", list(range(1, 13))), ("winter", [1, 2, 12]), ("spring", [3, 4, 5]),
                       ("summer", [6, 7, 8]), ("autumn", [9, 10, 11])]:
            v, c = seas(mm, "precip", "sum")
            s[nm + "Rain"] = v
            s[nm + "RainComplete"] = c
        s["annualT"], s["annualComplete"] = seas(list(range(1, 13)), "tmean", "mean")
        s["file"] = f"region/weather/{y}.json"
        index["years"].append(s)
    write_json(OUT / "index.json", index, indent=1)
    log(f"wrote {len(years)} year files")

    # 5) NASA POWER cross-check (Tunis, 2023)
    xp = next(p for p in pts_out if p["id"] == "tunis")
    power = http_json("https://power.larc.nasa.gov/api/temporal/daily/point",
                      cache_path=CACHE_W / "power_tunis_2023.json",
                      params={"parameters": "T2M,T2M_MIN,T2M_MAX,PRECTOTCORR,RH2M", "community": "AG",
                              "longitude": xp["requestLon"], "latitude": xp["requestLat"],
                              "start": "20230101", "end": "20231231", "format": "JSON"}, timeout=180)
    pp = power["properties"]["parameter"]
    pdays = sorted(pp["T2M"].keys())
    ip = [i for i, p in enumerate(pts_out) if p["id"] == "tunis"][0]
    sel = np.array([d.year == 2023 for d in dates])
    cmp = {"point": xp, "year": 2023, "powerSource": "NASA POWER daily point API (MERRA-2 meteorology, community AG)",
           "powerUrl": "https://power.larc.nasa.gov/api/temporal/daily/point", "vars": {}}
    pairs = {"tmean": "T2M", "tmin": "T2M_MIN", "tmax": "T2M_MAX", "precip": "PRECTOTCORR", "rh": "RH2M"}
    for k, pk in pairs.items():
        a = V[k][ip, sel]
        b = np.array([pp[pk][dd] for dd in pdays], float)
        b[b <= -990] = np.nan
        f = np.isfinite(a) & np.isfinite(b)
        res = {"n": int(f.sum()), "meanOpenMeteo": float(np.mean(a[f])), "meanPower": float(np.mean(b[f])),
               "bias": float(np.mean(a[f] - b[f])), "rmse": float(np.sqrt(np.mean((a[f] - b[f]) ** 2))),
               "r": float(np.corrcoef(a[f], b[f])[0, 1])}
        if k == "precip":
            res["totalOpenMeteo"] = float(np.sum(a[f]))
            res["totalPower"] = float(np.sum(b[f]))
            ma = np.array([a[f][np.array([dates[sel][f][j].month == mo for j in range(f.sum())])].sum()
                           for mo in range(1, 13)])
            mb = np.array([b[f][np.array([dates[sel][f][j].month == mo for j in range(f.sum())])].sum()
                           for mo in range(1, 13)])
            res["monthlyR"] = float(np.corrcoef(ma, mb)[0, 1])
            res["wetDayAgreement"] = float(np.mean((a[f] >= 1) == (b[f] >= 1)))
        cmp["vars"][k] = res
        log(f"  POWER vs Open-Meteo {k}: bias {res['bias']:.2f} rmse {res['rmse']:.2f} r {res['r']:.3f}")
    cmp["series"] = {"dates": [str(d) for d in dates[sel]],
                     "openmeteo_tmean": dec_list(V["tmean"][ip, sel], 1),
                     "power_tmean": [pp["T2M"][d] for d in pdays],
                     "openmeteo_precip": dec_list(V["precip"][ip, sel], 1),
                     "power_precip": [pp["PRECTOTCORR"][d] for d in pdays]}
    write_json(WORK / "weather_crosscheck.json", cmp, indent=1)

    record_status("01_weather", "points", len(pts_out))
    record_status("01_weather", "lastDate", str(last_date))
    record_status("01_weather", "fallback", fallback)
    record_status("01_weather", "precipNote", "ERA5-Land precipitation_sum returned null from Open-Meteo for all tested points; ERA5 precipitation used")

    files = [rel_public(OUT / f"{y}.json") for y in years] + [rel_public(OUT / "index.json")]
    upsert_dataset({
        "id": "open-meteo-era5-land",
        "title": "Open-Meteo historical weather API: ERA5-Land daily temperature and humidity, ERA5 daily precipitation",
        "provider": "Open-Meteo.com, data from ECMWF ERA5-Land and ERA5 (Copernicus Climate Change Service)",
        "url": API,
        "licence": "CC BY 4.0 (Open-Meteo); ERA5 and ERA5-Land under the Copernicus licence (free use with attribution)",
        "attribution": "Weather data by Open-Meteo.com (CC BY 4.0). Contains modified Copernicus Climate Change Service information 2026 (ERA5, ERA5-Land; Hersbach et al. 2020; Munoz-Sabater et al. 2021). Neither the European Commission nor ECMWF is responsible for any use of this information.",
        "files": files,
        "notes": (f"{len(pts_out)} points (OSM place coordinates, merged when two fall in the same ERA5-Land cell), "
                  f"daily {START} to {last_date} (last date where all points have data). models=era5_land for "
                  "tmean/tmin/tmax/rh, models=era5 for precipitation because ERA5-Land precipitation_sum is null in the API. "
                  "elevation=nan (no downscaling); point lon/lat and elevation are the ERA5-Land grid cell. "
                  "timezone Africa/Tunis for daily aggregation."),
    })
    upsert_dataset({
        "id": "nasa-power-daily",
        "title": "NASA POWER daily point data (cross-check only)",
        "provider": "NASA Langley Research Center, POWER project",
        "url": "https://power.larc.nasa.gov/api/temporal/daily/point",
        "licence": "Public domain (NASA data, no restrictions); POWER asks for acknowledgement",
        "attribution": "These data were obtained from the NASA Langley Research Center (LaRC) POWER Project funded through the NASA Earth Science/Applied Science Program.",
        "files": [],
        "notes": "Tunis point, 2023, T2M, T2M_MIN, T2M_MAX, PRECTOTCORR, RH2M. Used only to cross-validate Open-Meteo in docs/data-quality.md; not shipped in the bundle.",
    })


if __name__ == "__main__":
    main()
