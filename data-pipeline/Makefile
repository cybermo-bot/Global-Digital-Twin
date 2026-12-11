# Sentinel data pipeline. make is not installed on the Windows dev machine:
# use `python run_all.py` there. Each target runs one numbered step.
PY ?= .venv/Scripts/python
ifeq ($(OS),)
PY := .venv/bin/python
endif

STEPS = weather dem landcover population livestock ndvi osm village sentinel2 planet birds masks surround grid quality manifest

.PHONY: all venv $(STEPS) clean-bundle

all: $(STEPS)

venv:
	py -3.10 -m venv .venv || python3.10 -m venv .venv
	$(PY) -m pip install --index-url https://pypi.org/simple -r requirements.txt

weather:
	$(PY) 01_weather.py
dem:
	$(PY) 02_dem.py
landcover: dem
	$(PY) 03_landcover.py
population: landcover
	$(PY) 04_population.py
livestock: landcover
	$(PY) 05_livestock.py
ndvi:
	$(PY) 06_ndvi.py
osm: landcover population
	$(PY) 07_osm.py
village: dem landcover
	$(PY) 08_village.py
sentinel2: landcover village
	$(PY) 09_sentinel2.py
planet:
	$(PY) 10_planet.py
birds:
	$(PY) 11_birds.py
masks: dem osm village
	$(PY) 12_masks.py
surround: planet
	$(PY) 13_surround.py
grid:
	$(PY) 90_grid.py
quality: grid
	$(PY) 95_quality.py
manifest:
	$(PY) 99_manifest.py

clean-bundle:
	rm -rf ../public/data/region ../public/data/village ../public/data/planet ../public/data/bundle.json
