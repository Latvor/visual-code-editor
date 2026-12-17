"""Plain-text reports over the stock."""

from inventory.pricing import stock_value

__all__ = ["stock_value", "summary_line"]


def summary_line(stock):
    skus = len(stock.counts)
    units = sum(stock.counts.values())
    return f"{skus} SKUs, {units} units on hand"
