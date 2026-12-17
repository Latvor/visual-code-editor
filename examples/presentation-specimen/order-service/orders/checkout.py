"""Turn a cart into a priced, stock-checked order."""

from inventory.model import Stock
from inventory.pricing import apply_discount

BULK_UNITS = 50
BULK_RATE = 0.05


def checkout(cart, stock):
    if not isinstance(stock, Stock):
        raise TypeError("checkout needs a Stock")
    total = 0.0
    units = 0
    for sku, quantity, price in cart:
        stock.remove(sku, quantity)
        total += price * quantity
        units += quantity
    if units >= BULK_UNITS:
        total = apply_discount(total, BULK_RATE)
    return {"lines": len(cart), "units": units, "total": round(total, 2)}
