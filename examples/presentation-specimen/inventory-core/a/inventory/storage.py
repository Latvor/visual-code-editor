"""Saving and loading stock counts as JSON files."""

import json
from pathlib import Path


def save_stock(stock, path):
    Path(path).write_text(json.dumps(stock.counts, sort_keys=True), encoding="utf-8")


def load_stock(path):
    return json.loads(Path(path).read_text(encoding="utf-8"))
